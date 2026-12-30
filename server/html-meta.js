// ---------------------------------------------------------------------------
// Server-side meta for the SPA shell.
//
// Приложение — SPA, но поисковики и мессенджеры не выполняют JS так, как
// браузер. Раньше все адреса отдавали один и тот же <title> и description,
// поэтому объявления, категории и компании выглядели для них одной страницей.
//
// Здесь мы при отдаче index.html подставляем корректные title/description/
// canonical/Open Graph и JSON-LD для конкретного URL, а неизвестные адреса
// отдаём с HTTP 404 (а не 200), чтобы поисковик не плодил «мягкие 404».
//
// Модуль не трогает API и не влияет на работу SPA: клиент после гидратации
// всё равно обновляет метаданные через useSEO.
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import pool from './db.js';
import cache, { TTL } from './cache.js';

const SITE = process.env.PUBLIC_SITE_URL || 'https://okiok.ru';
const DEFAULT_TITLE = 'Доска объявлений OkiOk — купить и продать товары и услуги';
const DEFAULT_DESCRIPTION =
  'Бесплатная доска объявлений OkiOk: купить и продать авто, недвижимость, электронику, товары и услуги. ДНР, ЛНР, Крым, новые регионы и другие города России.';

// Страницы, которые не должны попадать в индекс: личный кабинет, служебные
// разделы и формы авторизации.
const NOINDEX_PREFIXES = [
  '/dashboard',
  '/admin',
  '/operator',
  '/messages',
  '/support',
  '/wallet',
  '/notifications',
  '/create',
  '/edit/',
  '/promote/',
  '/signin',
  '/signup',
  '/forgot',
  '/reset-password',
  '/verify-email',
  '/payment-success',
  '/payment-error',
  '/company/join/',
  '/company/edit',
  '/forum/topic/',
  '/dashboard/company',
];

// Публичные статические маршруты (без параметров).
const STATIC_ROUTES = new Map([
  ['/', null],
  ['/catalog', { title: 'Каталог категорий', description: 'Все категории объявлений: транспорт, недвижимость, электроника, работа, услуги и другие.' }],
  ['/search', { title: 'Поиск объявлений', description: 'Поиск товаров и услуг по всей стране: фильтры по цене, городу и категории.' }],
  ['/shops', { title: 'Шопсы — видео-витрины продавцов', description: 'Короткие вертикальные видео о товарах: смотрите, выбирайте и покупайте.' }],
  ['/stores', { title: 'Магазины и компании', description: 'Каталог проверенных магазинов и компаний с рейтингами и отзывами.' }],
  ['/forum', { title: 'Форум | OkiOk', description: 'Обсуждения и вопросы покупателей и продавцов OkiOk.' }],
  ['/pricing', { title: 'Платные услуги и продвижение', description: 'Тарифы продвижения объявлений: больше показов, выше в выдаче, быстрее продажи.' }],
  ['/rules', { title: 'Правила площадки', description: 'Правила размещения объявлений и поведения на площадке.' }],
  ['/contacts', { title: 'Контакты', description: 'Связаться с поддержкой площадки.' }],
  ['/offer', { title: 'Публичная оферта', description: 'Условия оказания информационных услуг.' }],
  ['/privacy', { title: 'Политика конфиденциальности', description: 'Как мы собираем и защищаем персональные данные.' }],
  ['/user-agreement', { title: 'Пользовательское соглашение', description: 'Условия использования площадки.' }],
]);

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function truncate(text, max = 160) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}

function absoluteUrl(pathOrUrl) {
  if (!pathOrUrl) return null;
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  return `${SITE}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;
}

function formatPrice(price, currency) {
  const value = Number(price);
  if (!Number.isFinite(value) || value <= 0) return 'Цена договорная';
  const formatted = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 }).format(value);
  return `${formatted} ${currency === 'RUB' || !currency ? '₽' : currency}`;
}

/** Кэш «путь -> метаданные» на минуту: шаблон SPA запрашивается часто. */
async function cached(key, ttl, loader) {
  const hit = cache.get(`html-meta:${key}`);
  if (hit !== undefined) return hit;
  const value = await loader();
  cache.set(`html-meta:${key}`, value, ttl);
  return value;
}

async function getSiteSettings() {
  return cached('settings', TTL.MEDIUM, async () => {
    const { rows } = await pool.query(
      'SELECT site_name, hero_title, hero_subtitle FROM site_settings WHERE id = 1'
    );
    return rows[0] || {};
  });
}

async function metaForListing(slug) {
  return cached(`listing:${slug}`, TTL.SHORT, async () => {
    const { rows } = await pool.query(
      `SELECT l.title, l.slug, l.description, l.price, l.currency, l.city, l.images,
              l.updated_at, c.name AS category_name, co.name AS company_name
         FROM listings l
         LEFT JOIN categories c ON c.id = l.category_id
         LEFT JOIN companies co ON co.id = l.company_id
        WHERE l.slug = $1 AND l.status IN ('active','boosted') AND l.type = 'regular'
        LIMIT 1`,
      [slug]
    );
    const row = rows[0];
    if (!row) return null;

    const image = Array.isArray(row.images) && row.images.length ? absoluteUrl(row.images[0]) : null;
    const price = formatPrice(row.price, row.currency);
    const title = `${row.title} — ${price}${row.city ? `, ${row.city}` : ''} | OkiOk`;
    const description = truncate(
      row.description || `${row.title}${row.city ? ` в ${row.city}` : ''}. ${price}. Смотрите фото и подробности на OkiOk.`
    );
    const url = `${SITE}/product/${row.slug}`;

    return {
      title,
      description,
      image,
      url,
      status: 200,
      type: 'product',
      structuredData: {
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: row.title,
        description: truncate(row.description, 500),
        image: image || undefined,
        url,
        category: row.category_name || undefined,
        offers: {
          '@type': 'Offer',
          price: Number(row.price) > 0 ? Number(row.price) : undefined,
          priceCurrency: row.currency || 'RUB',
          availability: 'https://schema.org/InStock',
          url,
        },
        ...(row.company_name
          ? { seller: { '@type': 'Organization', name: row.company_name } }
          : {}),
      },
    };
  });
}

async function metaForCategory(slug) {
  return cached(`category:${slug}`, TTL.MEDIUM, async () => {
    const { rows } = await pool.query(
      'SELECT name, slug FROM categories WHERE slug = $1 AND is_active = true LIMIT 1',
      [slug]
    );
    const row = rows[0];
    if (!row) return null;
    return {
      title: `${row.name} — объявления в категории | OkiOk`,
      description: truncate(`Объявления в категории «${row.name}»: актуальные предложения с фото, ценами и описанием.`),
      url: `${SITE}/category/${row.slug}`,
      status: 200,
      type: 'website',
    };
  });
}

async function metaForCompany(slug) {
  return cached(`company:${slug}`, TTL.MEDIUM, async () => {
    const { rows } = await pool.query(
      `SELECT name, slug, description, logo, cover_image, rating, reviews_count
         FROM companies
        WHERE slug = $1 AND is_active = true AND status = 'active'
        LIMIT 1`,
      [slug]
    );
    const row = rows[0];
    if (!row) return null;
    const image = absoluteUrl(row.cover_image || row.logo);
    return {
      title: `${row.name} — магазин на OkiOk`,
      description: truncate(
        row.description || `${row.name}: товары и объявления, рейтинг ${Number(row.rating || 0).toFixed(1)}, отзывы покупателей.`
      ),
      image,
      url: `${SITE}/company/${row.slug}`,
      status: 200,
      type: 'website',
      structuredData: {
        '@context': 'https://schema.org',
        '@type': 'Store',
        name: row.name,
        description: truncate(row.description, 500),
        image: image || undefined,
        url: `${SITE}/company/${row.slug}`,
        ...(Number(row.reviews_count) > 0
          ? {
              aggregateRating: {
                '@type': 'AggregateRating',
                ratingValue: Number(row.rating),
                reviewCount: Number(row.reviews_count),
              },
            }
          : {}),
      },
    };
  });
}

async function metaForStore(userId) {
  return cached(`store:${userId}`, TTL.MEDIUM, async () => {
    const { rows } = await pool.query(
      `SELECT id, name, business_name, business_logo, business_description
         FROM profiles WHERE id = $1 AND is_blocked = false LIMIT 1`,
      [userId]
    );
    const row = rows[0];
    if (!row) return null;
    const name = row.business_name || row.name || 'Продавец';
    return {
      title: `${name} — объявления продавца | OkiOk`,
      description: truncate(row.business_description || `Все объявления продавца ${name} на OkiOk.`),
      image: absoluteUrl(row.business_logo),
      url: `${SITE}/store/${row.id}`,
      status: 200,
      type: 'website',
    };
  });
}

/** Серверный SEO-блок главной: заголовок, описание и ссылки на региональные подборки. */
function homeSeoHtml() {
  const links = [
    ['doska-obyavleniy-dnr', 'Доска объявлений ДНР'],
    ['doska-obyavleniy-lnr', 'Доска объявлений ЛНР'],
    ['doska-obyavleniy-krym', 'Доска объявлений Крым'],
    ['doska-obyavleniy-novye-regiony', 'Доска объявлений — новые регионы'],
    ['kupit-dnr', 'Купить в ДНР'],
    ['prodat-dnr', 'Продать в ДНР'],
    ['doska-obyavleniy-donetsk', 'Доска объявлений Донецк'],
    ['doska-obyavleniy-lugansk', 'Доска объявлений Луганск'],
    ['doska-obyavleniy-simferopol', 'Доска объявлений Симферополь'],
    ['doska-obyavleniy-sevastopol', 'Доска объявлений Севастополь'],
    ['avto-dnr', 'Автомобили в ДНР'],
    ['nedvizhimost-krym', 'Недвижимость Крым'],
  ];
  return `<article class="ok-seo-static" style="max-width:1100px;margin:0 auto;padding:24px 16px;font-family:system-ui,Segoe UI,Arial,sans-serif;line-height:1.55">`
    + '<h1>Доска объявлений OkiOk — купить и продать товары и услуги</h1>'
    + '<p>OkiOk — бесплатная доска объявлений: автомобили, недвижимость, электроника, одежда, товары для дома, работа и услуги. Размещайте объявления бесплатно и находите предложения в своём городе.</p>'
    + `<nav aria-label="Доска объявлений по регионам"><h2>Объявления по регионам</h2><ul class="ok-seo-list">${links.map(([slug, title]) => `<li><a href="/l/${slug}">${title}</a></li>`).join('')}</ul></nav>`
    + '</article>';
}

/** Объявления для серверного SEO-блока лендинга (/l/:slug). */
async function landingListings(landing, limit = 12) {
  const where = ["l.status IN ('active','boosted')", "l.type = 'regular'"];
  const params = [];
  let p = 1;
  if (landing.filter_key === 'region' && landing.filter_value) {
    const slugs = String(landing.filter_value)
      .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (slugs.length) {
      where.push(`EXISTS (
        SELECT 1 FROM cities rc
        JOIN regions rr ON rr.id = rc.region_id
        WHERE (rr.slug = ANY($${p}::text[]) OR lower(rr.name) = lower($${p}::text))
          AND lower(trim(l.city)) = lower(rc.name)
      )`);
      params.push(slugs);
      p++;
    }
  }
  if (landing.city) {
    where.push(`l.city ILIKE $${p}`);
    params.push(`%${landing.city}%`);
    p++;
  }
  if (landing.category_id) {
    where.push(`l.category_id IN (
      WITH RECURSIVE tree AS (
        SELECT id FROM categories WHERE id = $${p}
        UNION ALL
        SELECT c.id FROM categories c JOIN tree t ON c.parent_id = t.id
      )
      SELECT id FROM tree
    )`);
    params.push(landing.category_id);
    p++;
  }
  const { rows } = await pool.query(
    `SELECT l.title, l.slug, l.price, l.currency, l.city
       FROM listings l
      WHERE ${where.join(' AND ')}
      ORDER BY (l.is_featured = true AND l.featured_until > now()) DESC,
               l.updated_at DESC
      LIMIT ${limit}`,
    params
  );
  return rows;
}

/**
 * SEO-лендинг /l/:slug: мета, серверный HTML (заголовок, текст, объявления,
 * ссылки на другие подборки), JSON-LD CollectionPage + BreadcrumbList +
 * FAQPage + ItemList. Нужен, чтобы Яндекс видел контент без выполнения JS.
 */
async function metaForLanding(slug) {
  return cached(`landing:${slug}`, TTL.SHORT, async () => {
    const { rows } = await pool.query(
      `SELECT s.id, s.slug, s.category_id, s.city, s.filter_key, s.filter_value,
              s.h1, s.title, s.description, s.text_body, s.updated_at,
              c.name AS category_name, c.slug AS category_slug
         FROM seo_landings s
         LEFT JOIN categories c ON c.id = s.category_id
        WHERE s.slug = $1 AND s.is_active = true
        LIMIT 1`,
      [slug]
    );
    const landing = rows[0];
    if (!landing) return null;

    const [listings, otherLandings] = await Promise.all([
      landingListings(landing).catch(() => []),
      pool.query(
        `SELECT slug, h1 FROM seo_landings
          WHERE is_active = true AND slug <> $1
          ORDER BY views_count DESC, updated_at DESC
          LIMIT 10`,
        [slug]
      ).then((r) => r.rows).catch(() => []),
    ]);

    const h1 = landing.h1 || 'Подборка объявлений';
    const description = truncate(
      landing.description
        || `${h1}: актуальные объявления с фото и ценами на доске объявлений OkiOk.`
    );
    const url = `${SITE}/l/${encodeURIComponent(landing.slug)}`;
    const paragraphs = String(landing.text_body || '')
      .split(/\n+/).map((x) => x.trim()).filter(Boolean);

    // Вопросы для FAQPage и видимого блока (уникальны для типа страницы).
    const isRegion = landing.filter_key === 'region';
    const wherePhrase = landing.city
      ? `в ${landing.city}`
      : (h1.toLowerCase().includes('крым') ? 'в Крыму'
        : h1.toLowerCase().includes('днр') ? 'в ДНР'
          : h1.toLowerCase().includes('лнр') ? 'в ЛНР'
            : 'в вашем регионе');
    const faq = [
      {
        q: `Как разместить объявление ${wherePhrase} на OkiOk?`,
        a: 'Зарегистрируйтесь, нажмите «Разместить», выберите категорию, добавьте фото, описание и цену. Публикация обычного объявления бесплатна.',
      },
      {
        q: `Сколько стоит подать объявление ${wherePhrase}?`,
        a: 'Размещение обычных объявлений на доске OkiOk бесплатно. Платные услуги нужны только для дополнительного продвижения: поднятия в топ, VIP или выделения цветом.',
      },
      {
        q: isRegion || landing.city
          ? 'Можно ли купить и продать товар без комиссии?'
          : 'Как найти нужное объявление?',
        a: isRegion || landing.city
          ? 'Да, OkiOk позволяет покупателям и продавцам общаться напрямую в чате и договариваться о сделке без комиссии площадки.'
          : 'Используйте поиск и фильтры по категории, городу, цене и характеристикам — они помогут быстро найти подходящие предложения.',
      },
    ];

    // Серверный HTML внутри #root: виден поисковикам без JS, затем React
    // заменяет содержимое при гидратации (createRoot().render()).
    const esc = escapeHtml;
    const listingHtml = listings.length
      ? `<h2>Свежие объявления</h2><ul class="ok-seo-list">${listings.map((l) => {
          const price = formatPrice(l.price, l.currency);
          const title = esc(l.title || 'Объявление');
          return `<li><a href="/product/${encodeURIComponent(l.slug)}">${title}</a> — ${esc(price)}${l.city ? `, ${esc(l.city)}` : ''}</li>`;
        }).join('')}</ul>`
      : '<p>Объявления в этом разделе появляются по мере публикации — добавьте своё первым.</p>';
    const linksHtml = otherLandings.length
      ? `<nav class="ok-seo-links" aria-label="Другие подборки"><h2>Смотрите также</h2><ul class="ok-seo-list">${otherLandings.map((l) => `<li><a href="/l/${encodeURIComponent(l.slug)}">${esc(l.h1 || l.slug)}</a></li>`).join('')}</ul></nav>`
      : '';
    const faqHtml = `<h2>Частые вопросы</h2>${faq.map((f) => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join('')}`;
    const textHtml = paragraphs.map((t) => `<p>${esc(t)}</p>`).join('');

    const seoHtml = `<article class="ok-seo-static" style="max-width:1100px;margin:0 auto;padding:24px 16px;font-family:system-ui,Segoe UI,Arial,sans-serif;line-height:1.55">`
      + `<h1>${esc(h1)}</h1>${textHtml}${listingHtml}${faqHtml}${linksHtml}</article>`;

    const graph = [
      {
        '@type': 'CollectionPage',
        '@id': `${url}#page`,
        name: h1,
        description,
        url,
        inLanguage: 'ru-RU',
        isPartOf: { '@type': 'WebSite', name: 'OkiOk', url: `${SITE}/` },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Главная', item: `${SITE}/` },
          { '@type': 'ListItem', position: 2, name: h1, item: url },
        ],
      },
      {
        '@type': 'FAQPage',
        mainEntity: faq.map((f) => ({
          '@type': 'Question',
          name: f.q,
          acceptedAnswer: { '@type': 'Answer', text: f.a },
        })),
      },
    ];
    if (listings.length) {
      graph.push({
        '@type': 'ItemList',
        numberOfItems: listings.length,
        itemListElement: listings.map((l, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          url: `${SITE}/product/${encodeURIComponent(l.slug)}`,
          name: l.title || 'Объявление',
        })),
      });
    }

    return {
      title: landing.title || `${h1} | OkiOk`,
      description,
      url,
      status: 200,
      noindex: false,
      type: 'website',
      seoHtml,
      structuredData: { '@context': 'https://schema.org', '@graph': graph },
    };
  });
}

/**
 * Возвращает метаданные для конкретного пути.
 * status = 404 означает, что такой страницы нет и её нельзя индексировать.
 */
export async function resolveMeta(pathname, hostname = '') {
  const path = pathname !== '/' ? pathname.replace(/\/+$/, '') : '/';

  // Поддомен магазина: company.okiok.ru → витрина компании.
  const host = String(hostname).split(':')[0].toLowerCase();
  if (host.endsWith('.okiok.ru') && host !== 'www.okiok.ru') {
    const sub = host.slice(0, -'.okiok.ru'.length);
    if (/^[a-z0-9][a-z0-9-]{1,30}$/.test(sub)) {
      const r = await pool.query(
        `SELECT c.slug, c.name, c.description
           FROM company_domains d
           JOIN companies c ON c.id = d.company_id
          WHERE lower(d.subdomain) = $1 AND d.status = 'active'
            AND (d.expires_at IS NULL OR d.expires_at > now())
            AND c.is_active = true AND c.status = 'active'
          LIMIT 1`,
        [sub]
      ).catch(() => ({ rows: [] }));
      const shop = r.rows[0];
      if (!shop) {
        return {
          title: 'Магазин не найден | OkiOk',
          description: DEFAULT_DESCRIPTION,
          url: `https://${host}/`,
          status: 404,
          noindex: true,
          shopHost: true,
        };
      }
      return {
        title: `${shop.name} — магазин на OkiOk`,
        description: shop.description || DEFAULT_DESCRIPTION,
        url: `https://${host}/`,
        status: 200,
        shopSlug: shop.slug,
        shopHost: true,
        noindex: false,
      };
    }
  }

  const noindex = NOINDEX_PREFIXES.some((p) => path === p || path.startsWith(p));
  if (noindex) {
    return { title: DEFAULT_TITLE, description: DEFAULT_DESCRIPTION, url: `${SITE}${path}`, status: 200, noindex: true };
  }

  // Результаты поиска не индексируем: комбинаций запросов бесконечно много,
  // и они создают дубли категорий. Сама страница при этом доступна.
  if (path === '/search') {
    return {
      title: 'Поиск объявлений | OkiOk',
      description: 'Поиск товаров и услуг по всей стране: фильтры по цене, городу и категории.',
      url: `${SITE}/search`,
      status: 200,
      noindex: true,
    };
  }

  if (STATIC_ROUTES.has(path)) {
    const staticMeta = STATIC_ROUTES.get(path);
    if (!staticMeta) {
      const settings = await getSiteSettings().catch(() => ({}));
      const siteName = String(settings.site_name || '').trim();
      // Название площадки в БД — «Объявления», и шаблон
      // «Объявления — объявления и магазины» читался бы как ошибка.
      // Для такого общего названия используем отдельный заголовок.
      const isGenericName = !siteName || /^объявлени/i.test(siteName);
      const title = isGenericName
        ? 'Доска объявлений OkiOk — купить и продать товары и услуги'
        : `${siteName} — доска объявлений: купить и продать`;
      return {
        title,
        description: DEFAULT_DESCRIPTION,
        url: `${SITE}/`,
        status: 200,
        seoHtml: homeSeoHtml(),
      };
    }
    return { ...staticMeta, url: `${SITE}${path}`, status: 200 };
  }

  let m;
  if ((m = path.match(/^\/product\/([^/]+)$/))) {
    const meta = await metaForListing(decodeURIComponent(m[1])).catch(() => null);
    return meta || { title: 'Объявление не найдено | OkiOk', description: DEFAULT_DESCRIPTION, url: `${SITE}${path}`, status: 404, noindex: true };
  }
  if ((m = path.match(/^\/category\/([^/]+)$/))) {
    const meta = await metaForCategory(decodeURIComponent(m[1])).catch(() => null);
    return meta || { title: 'Категория не найдена | OkiOk', description: DEFAULT_DESCRIPTION, url: `${SITE}${path}`, status: 404, noindex: true };
  }
  if ((m = path.match(/^\/company\/([^/]+)$/))) {
    const meta = await metaForCompany(decodeURIComponent(m[1])).catch(() => null);
    return meta || { title: 'Магазин не найден | OkiOk', description: DEFAULT_DESCRIPTION, url: `${SITE}${path}`, status: 404, noindex: true };
  }
  if ((m = path.match(/^\/store\/([^/]+)$/))) {
    const meta = await metaForStore(decodeURIComponent(m[1])).catch(() => null);
    return meta || { title: 'Продавец не найден | OkiOk', description: DEFAULT_DESCRIPTION, url: `${SITE}${path}`, status: 404, noindex: true };
  }
  if ((m = path.match(/^\/l\/([^/]+)$/))) {
    const meta = await metaForLanding(decodeURIComponent(m[1])).catch(() => null);
    return meta || { title: 'Страница не найдена | OkiOk', description: DEFAULT_DESCRIPTION, url: `${SITE}${path}`, status: 404, noindex: true };
  }

  return {
    title: 'Страница не найдена | OkiOk',
    description: DEFAULT_DESCRIPTION,
    url: `${SITE}${path}`,
    status: 404,
    noindex: true,
  };
}

/** Подставляет метаданные в HTML-шаблон сборки. */
export function applyMeta(template, meta) {
  const title = escapeHtml(meta.title || DEFAULT_TITLE);
  const description = escapeHtml(meta.description || DEFAULT_DESCRIPTION);
  const canonical = escapeHtml(meta.url || SITE + '/');

  // Замена через функцию: в строке-замене `$&`, `$'` и т.п. разворачиваются
  // в части шаблона, а заголовок объявления полностью контролирует пользователь.
  let html = template
    .replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${title}</title>`)
    .replace(
      /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
      () => `<meta name="description" content="${description}" />`
    );

  // Open Graph / Twitter — заменяем значения, если теги уже есть.
  html = html
    .replace(/<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i, () => `<meta property="og:title" content="${title}" />`)
    .replace(/<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i, () => `<meta property="og:description" content="${description}" />`)
    .replace(/<meta\s+property="og:type"\s+content="[^"]*"\s*\/?>/i, () => `<meta property="og:type" content="${escapeHtml(meta.type || 'website')}" />`)
    .replace(/<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i, () => `<meta name="twitter:title" content="${title}" />`)
    .replace(/<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/i, () => `<meta name="twitter:description" content="${description}" />`)
    .replace(
      /<meta\s+name="robots"\s+content="[^"]*"\s*\/?>/i,
      () => `<meta name="robots" content="${meta.noindex ? 'noindex, nofollow' : 'index, follow'}" />`
    );

  const extra = [];
  // Если в шаблоне не было какого-то OG-тега, добавляем его.
  if (!/<meta\s+property="og:title"/i.test(html)) {
    extra.push(`<meta property="og:title" content="${title}" />`);
  }
  if (!/<meta\s+property="og:description"/i.test(html)) {
    extra.push(`<meta property="og:description" content="${description}" />`);
  }
  if (!/<meta\s+property="og:type"/i.test(html)) {
    extra.push(`<meta property="og:type" content="${escapeHtml(meta.type || 'website')}" />`);
  }
  const setOrPush = (re, tag) => {
    if (re.test(html)) html = html.replace(re, () => tag);
    else extra.push(tag);
  };
  setOrPush(/<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i, `<link rel="canonical" href="${canonical}" />`);
  setOrPush(/<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:url" content="${canonical}" />`);
  // Превью в мессенджерах: если у страницы нет своей картинки, показываем
  // логотип площадки, а не пустой блок.
  const ogImage =
    meta.image || (meta.status === 200 && !meta.noindex ? `${SITE}/pwa-512x512.png` : null);
  if (ogImage) {
    const image = escapeHtml(ogImage);
    const hasOgImage = /<meta\s+property="og:image"/i.test(html);
    const hasTwitterImage = /<meta\s+name="twitter:image"/i.test(html);
    if (hasOgImage) {
      html = html.replace(
        /<meta\s+property="og:image"\s+content="[^"]*"\s*\/?>/i,
        `<meta property="og:image" content="${image}" />`
      );
    } else {
      extra.push(`<meta property="og:image" content="${image}" />`);
    }
    if (hasTwitterImage) {
      html = html.replace(
        /<meta\s+name="twitter:image"\s+content="[^"]*"\s*\/?>/i,
        `<meta name="twitter:image" content="${image}" />`
      );
    } else {
      extra.push(`<meta name="twitter:image" content="${image}" />`);
    }
  }
  if (meta.structuredData) {
    // JSON.stringify уже экранирует кавычки; закрывающий </script> внутри
    // строки мог бы оборвать тег, поэтому дополнительно экранируем "<".
    const json = JSON.stringify(meta.structuredData).replace(/</g, '\\u003c');
    extra.push(`<script type="application/ld+json">${json}</script>`);
  }

  let out = html.replace('</head>', `${extra.join('\n    ')}\n  </head>`);
  // Серверный SEO-контент (например, для /l/:slug): вставляется в #root до
  // загрузки JS, чтобы поисковые роботы видели заголовок, текст и ссылки.
  if (meta.seoHtml) {
    out = out.replace('<!--OKI_SEO_HTML-->', () => meta.seoHtml);
  }
  return out;
}

/** Читает index.html из dist с проверкой mtime (переживает пересборку). */
export function createTemplateReader(indexPath) {
  let cachedHtml = null;
  let cachedMtime = 0;

  return function readTemplate() {
    const stat = fs.statSync(indexPath);
    const mtime = stat.mtimeMs;
    if (cachedHtml && mtime === cachedMtime) return cachedHtml;
    cachedHtml = fs.readFileSync(indexPath, 'utf8');
    cachedMtime = mtime;
    return cachedHtml;
  };
}
