import express from 'express';
import { createHash } from 'node:crypto';
import pool from '../db.js';
import { auth, optionalAuth, adminOnly, asyncHandler } from '../auth.js';
import { uniqueSlug } from '../utils/slugify.js';
import { sendAdminNotifications } from '../notifications.js';
import cache, { TTL } from '../cache.js';
import { isUuid, forbidden, badRequest } from '../errors.js';
import { applyBoostCreditsToListings } from './userServices.js';
import {
  saveListingAttributes,
  attachListingAttributes,
  resolveSearchFilters,
  getDictItemDescendants,
  getDictItemsByIds,
} from '../lib/classification.js';
import { escapeLike, normalizeSearchTerms, parseSynonyms, expandTerm } from '../lib/search.js';

const router = express.Router();

// Сдвиг видимой части VIP-карусели. Когда VIP меньше лимита и возвращаются
// все, порядок сам по себе не меняется — сдвигаем его на две карточки
// (столько видно в приложении), чтобы после обновления страницы были другие.
let featuredDisplayCursor = 0;

// Statuses understood by the system. Values are whitelisted and parametrized —
// never interpolated into SQL.
const PUBLIC_STATUSES = ['active', 'boosted'];
// Статусы, которые владелец видит в своих объявлениях (read-only фильтр).
const OWNER_STATUSES = ['pending', 'draft', 'blocked', 'completed'];
const ALL_STATUSES = [...PUBLIC_STATUSES, ...OWNER_STATUSES];
// Статусы, которые владелец может выставить САМ: черновик, отправка на
// модерацию и «продано». 'active' требует модерации, 'blocked' — только
// админ, 'boosted' — только после оплаты услуги (код в userServices.js)
// или администратор. PUBLIC_STATUSES оставляем для чтения/фильтров.
const OWNER_WRITABLE_STATUSES = ['draft', 'pending', 'completed'];
const MODERATED_STATUSES = ['active', 'blocked', 'boosted'];

/**
 * Условия WHERE для фильтров категории (EAV).
 *
 * Приходят как объект из query-строки:
 *   filters[rooms]=2
 *   filters[area_min]=40&filters[area_max]=80
 *   filters[color]=black&filters[color]=white   (мультивыбор)
 *   filters[vacuumed]=true                      (чекбокс)
 *
 * Тип определяется по форме значения, а не по таблице: у диапазонов есть
 * суффиксы _min/_max, у мультивыборов — несколько значений. Так подбор
 * остаётся одним запросом, без предварительного SELECT по category_filters.
 * Все значения уходят параметрами — пользовательский ввод в SQL не попадает.
 */
export function buildCategoryFilterConditions(resolved, params, startP) {
  const out = [];
  if (!resolved || typeof resolved !== 'object' || Array.isArray(resolved)) return out;
  let p = startP;
  // Алиасы fv/fd, а не lvf/cf: с короткими алиасами коррелированный
  // подзапрос в этой связке выдаёт «missing FROM-clause entry for table lvf»
  // на PostgreSQL 18 (проверено: с fv/fd — работает).
  for (const [key, val] of Object.entries(resolved)) {
    if (!val || !key) continue;
    const numericMin = val.min != null && Number.isFinite(Number(val.min));
    const numericMax = val.max != null && Number.isFinite(Number(val.max));

    // Диапазон min/max — условия ОДНОЙ строки EAV. Раньше они проверялись
    // разными EXISTS, из-за чего объявление со значением 42 не находилось
    // по filters[area_min]=40&filters[area_max]=80: первое условие брало
    // value_min (NULL), второе — value_max (тоже NULL).
    if (numericMin || numericMax) {
      const checks = [];
      const bounds = [];
      if (numericMin) {
        bounds.push(Number(val.min));
        checks.push(`COALESCE(fv.value_min, fv.value_number) >= $${p + 1 + bounds.length - 1}`);
      }
      if (numericMax) {
        bounds.push(Number(val.max));
        checks.push(`COALESCE(fv.value_max, fv.value_number) <= $${p + 1 + bounds.length - 1}`);
      }
      params.push(key, ...bounds);
      out.push({
        sql: `EXISTS (
          SELECT 1 FROM listing_filter_values fv JOIN category_filters fd ON fd.id = fv.filter_id
          WHERE fv.listing_id = l.id AND fd.key = $${p}
            AND ${checks.join(' AND ')})`,
        nextP: p + 1 + bounds.length,
      });
      p += 1 + bounds.length;
    }
    if (val.noMatch) {
      // Значение справочника не разрешилось — честный пустой результат,
      // а не выдача «все объявления» как при пустом массиве id.
      out.push({ sql: 'FALSE', nextP: p });
      continue;
    }
    if (Array.isArray(val.sensitive) && val.sensitive.length) {
      params.push(key, val.sensitive);
      out.push({ sql: `EXISTS (
        SELECT 1 FROM listing_sensitive_values sv JOIN category_filters fd ON fd.id = sv.attribute_id
        WHERE sv.listing_id = l.id AND fd.key = $${p}
          AND sv.digest = ANY($${p + 1}::text[]))`, nextP: p + 2 });
      p += 2;
    } else {
      const texts = Array.isArray(val.texts) ? val.texts : [];
      const nums = texts.map(Number).filter((n) => Number.isFinite(n));
      const ids = Array.isArray(val.ids) ? val.ids : [];
      if (texts.length || ids.length) {
        params.push(key, ids, texts, nums.length === texts.length ? nums : [null]);
        out.push({ sql: `EXISTS (
          SELECT 1 FROM listing_filter_values fv JOIN category_filters fd ON fd.id = fv.filter_id
          WHERE fv.listing_id = l.id AND fd.key = $${p}
            AND (fv.dict_item_id = ANY($${p + 1}::uuid[])
              OR fv.value_text = ANY($${p + 2}::text[])
              OR fv.value_number = ANY($${p + 3}::numeric[])))`, nextP: p + 4 });
        p += 4;
      }
    }
    if (val.bool !== null && val.bool !== undefined) {
      params.push(key, val.bool);
      out.push({ sql: `EXISTS (
        SELECT 1 FROM listing_filter_values fv JOIN category_filters fd ON fd.id = fv.filter_id
        WHERE fv.listing_id = l.id AND fd.key = $${p}
          AND (fv.value_boolean = $${p + 1}
               OR fv.value_text = CASE WHEN $${p + 1} THEN 'true' ELSE 'false' END))`, nextP: p + 2 });
      p += 2;
    }
  }
  return out;
}

// Нормализация и валидация значений вынесены в server/lib/classification.js,
// чтобы мастер публикации, поиск и админка использовали одну и ту же схему.

/**
 * Сохраняет значения фильтров объявления.
 * Ключи сверяются с описанием фильтров его категории: чужой ключ (например,
 * «rooms» для категории «Телефоны») молча игнорируется, а не падает.
 */
async function saveListingFilterValues(
  listingId,
  categoryId,
  filters,
  db = pool,
  strict = false,
  scenario = {}
) {
  return saveListingAttributes(listingId, categoryId, filters, {
    db,
    strict,
    scenarioKey: scenario.scenarioKey ?? null,
    scenarioVersion: scenario.scenarioVersion ?? null,
  });
}

/** Догружает значения фильтров к объявлениям одним запросом (без N+1). */
async function attachListingFilters(rows, options = {}) {
  return attachListingAttributes(rows, options);
}

const SEARCH_DEFAULTS = { smart: true, typoTolerance: true, minQueryLength: 2, synonyms: {} };

/** Настройки умного поиска из site_settings (кэш 5 минут, ошибка -> дефолты). */
export async function getSearchSettings() {
  const cached = cache.get('search:settings');
  if (cached) return cached;
  try {
    const { rows } = await pool.query(
      `SELECT s.search_smart_enabled, s.search_typo_tolerance, s.search_min_query_length, s.search_synonyms,
              EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') AS trgm_available
         FROM site_settings s WHERE s.id = 1`
    );
    const row = rows[0];
    const settings = row
      ? {
          smart: row.search_smart_enabled !== false,
          typoTolerance: row.search_typo_tolerance !== false && row.trgm_available === true,
          minQueryLength: Number(row.search_min_query_length) || 2,
          synonyms: parseSynonyms(row.search_synonyms),
        }
      : SEARCH_DEFAULTS;
    cache.set('search:settings', settings, TTL.MEDIUM);
    return settings;
  } catch {
    // Миграция 107 ещё не применена или БД недоступна - поиск работает по-старому.
    return SEARCH_DEFAULTS;
  }
}

// Builds a query/params for listing search with filters + pagination.
// Returns { sql, params } — caller adds ORDER BY/LIMIT/OFFSET.
function buildListingsQuery(q) {
  const where = [];
  const params = [];
  let p = 1;
  const searchRankParts = [];

  // Фильтр по категории: slug (веб) ИЛИ id (мобильное приложение) — поддерживаем
  // оба, чтобы поиск из мобилки (SearchScreen шлёт category=<id>) не молча игнорился.
  // Дерево рекурсивное: раньше подзапрос заглядывал только на один уровень,
  // и объявления в подкатегории второго уровня (напр. «Смартфоны» внутри
  // «Электроники») не находились при поиске по корневой категории.
  const categoryFilter = q.categorySlug || q.category;
  if (categoryFilter) {
    where.push(`l.category_id IN (
      WITH RECURSIVE tree AS (
        SELECT id FROM categories WHERE slug = $${p} OR id::text = $${p}
        UNION ALL
        SELECT c.id FROM categories c JOIN tree t ON c.parent_id = t.id
      )
      SELECT id FROM tree
    )`);
    params.push(categoryFilter);
    p++;
  }
  if (q.city) {
    where.push(`l.city ILIKE $${p}`);
    params.push(`%${q.city}%`);
    p++;
  }
  // Фильтр по региону (SEO-лендинги «Доска объявлений ДНР/ЛНР/Крым/...»):
  // принимает slug региона, несколько slug через запятую или название.
  if (q.region) {
    const regionRaw = String(q.region).trim().toLowerCase();
    const regionSlugs = regionRaw.split(',').map((s) => s.trim()).filter(Boolean);
    if (regionSlugs.length) {
      where.push(`EXISTS (
        SELECT 1 FROM cities rc
        JOIN regions rr ON rr.id = rc.region_id
        WHERE (rr.slug = ANY($${p}::text[]) OR lower(rr.name) = lower($${p}::text))
          AND lower(trim(l.city)) = lower(rc.name)
      )`);
      params.push(regionSlugs);
      p++;
    }
  }
  // VIP: ?featured=true оставляет только их (страница «Смотреть все VIP»),
  // ?excludeFeatured=true убирает их из обычной ленты, чтобы они не
  // дублировались с VIP-каруселью на главной.
  if (q.featured === true || q.featured === 'true' || q.featured === '1') {
    where.push(`l.is_featured = true AND l.featured_until > now()`);
  } else if (q.excludeFeatured === true || q.excludeFeatured === 'true' || q.excludeFeatured === '1') {
    where.push(`NOT (l.is_featured = true AND l.featured_until > now())`);
  }
  if (q.search) {
    // Умный поиск: запрос разбивается на слова (AND между словами, OR между
    // синонимами), каждое слово ищется в заголовке/описании/категории, а при
    // включённой настройке добавляется нечёткое совпадение pg_trgm (опечатки).
    const rawSearch = String(q.search).slice(0, 120).trim();
    const settings = q.searchSettings || SEARCH_DEFAULTS;
    const smart = settings.smart !== false;
    const minLength = Number(settings.minQueryLength) || 2;
    const terms = smart
      ? normalizeSearchTerms(rawSearch, { minLength })
      : (rawSearch ? [rawSearch.toLowerCase()] : []);
    const synonyms = smart ? parseSynonyms(settings.synonyms) : {};
    const typo = smart && settings.typoTolerance !== false;

    for (const term of terms) {
      const variants = smart ? expandTerm(term, synonyms) : [term];
      const termClauses = [];
      const termRanks = [];
      for (const variant of variants) {
        const escaped = escapeLike(variant);
        params.push(`%${escaped}%`);
        const likeP = p++;
        params.push(escaped);
        const rawP = p++;
        termClauses.push(
          `(l.title ILIKE $${likeP} ESCAPE '\\' OR l.description ILIKE $${likeP} ESCAPE '\\'` +
          ` OR lower(l.title) LIKE lower($${rawP}) || '%'` +
          ` OR EXISTS (SELECT 1 FROM categories sc WHERE sc.id = l.category_id AND sc.name ILIKE $${likeP} ESCAPE '\\'))`
        );
        termRanks.push(`(CASE
          WHEN lower(l.title) = lower($${rawP}) THEN 100
          WHEN lower(l.title) LIKE lower($${rawP}) || '%' THEN 60
          WHEN l.title ILIKE $${likeP} ESCAPE '\\' THEN 40
          WHEN EXISTS (SELECT 1 FROM categories sc2 WHERE sc2.id = l.category_id AND sc2.name ILIKE $${likeP} ESCAPE '\\') THEN 25
          WHEN l.description ILIKE $${likeP} ESCAPE '\\' THEN 10
          ELSE 0 END)`);
      }
      // Опечатки: pg_trgm-оператор % использует GIN-индексы из миграции 043.
      // Добавляем только для достаточно длинных слов, чтобы не шуметь на «в»/«на».
      if (typo && term.length >= 4) {
        params.push(term);
        const typoP = p++;
        termClauses.push(`(l.title % $${typoP} OR l.description % $${typoP})`);
        termRanks.push(`(CASE WHEN l.title % $${typoP} THEN 5 ELSE 0 END)`);
      }
      where.push(`(${termClauses.join(' OR ')})`);
      searchRankParts.push(`GREATEST(${termRanks.join(', ')})`);
    }
  }
  if (q.priceMin != null && q.priceMin !== '' && Number.isFinite(Number(q.priceMin))) {
    where.push(`l.price >= $${p}`);
    params.push(Number(q.priceMin));
    p++;
  }
  if (q.priceMax != null && q.priceMax !== '' && Number.isFinite(Number(q.priceMax))) {
    where.push(`l.price <= $${p}`);
    params.push(Number(q.priceMax));
    p++;
  }
  if (q.condition) {
    if (q.condition === 'new') {
      where.push(`(l.condition = $${p} OR l.condition = '' OR l.condition IS NULL)`);
    } else {
      where.push(`l.condition = $${p}`);
    }
    params.push(q.condition);
    p++;
  }
  if (q.companyId) {
    where.push(`l.company_id = $${p}`);
    params.push(q.companyId);
    p++;
  }
  if (q.userId) {
    where.push(`l.user_id = $${p}`);
    params.push(q.userId);
    p++;
  }
  // companyOnly (legacy) и sellerType — фильтр по типу продавца.
  if (q.companyOnly || q.sellerType === 'company') {
    where.push('l.company_id IS NOT NULL');
  }
  if (q.sellerType === 'private') {
    where.push('l.company_id IS NULL');
  }
  // Фильтр «Только проверенные магазины»: компании с одобренной админом
  // верификацией. Частные объявления при этом не затрагиваются.
  if (q.verified === true || q.verified === '1' || q.verified === 'true') {
    where.push(
      "l.company_id IS NOT NULL AND EXISTS (SELECT 1 FROM companies cv WHERE cv.id = l.company_id AND cv.verification_status = 'approved')"
    );
  }
  // Публичный каталог не показывает объявления неодобренных/отклонённых
  // компаний. Владелец своих объявлений и админ видят их независимо от статуса
  // компании — у них есть явный флаг q.isAdmin / q.ownerUserId.
  if (!q.isAdmin && !q.ownerUserId) {
    // EXEC-подзапрос, а не алиас comp: count-запрос не содержит JOIN companies.
    where.push(
      "(l.company_id IS NULL OR EXISTS (SELECT 1 FROM companies c2 WHERE c2.id = l.company_id AND c2.is_active = true AND c2.status = 'active'))"
    );
  }

  // ---- Фильтры категории (EAV: listing_filter_values) ----
  // Приходят как filters[key]=значение, например:
  //   ?filters[rooms]=2&filters[area_min]=40&filters[area_max]=80&filters[brand]=BMW
  // Тип фильтра берётся из category_filters, значения параметризуются —
  // пользовательский ввод в SQL не попадает.
  const filterConds = buildCategoryFilterConditions(q.resolvedFilters ?? q.filters, params, p);
  for (const cond of filterConds) where.push(cond.sql);
  p = filterConds.length ? filterConds[filterConds.length - 1].nextP : p;
  // status filter — restricted to public statuses unless admin/owner.
  let statusFilter = "l.status IN ('active','boosted')";
  const s = q.status ? String(q.status) : '';
  if (s && ALL_STATUSES.includes(s)) {
    if (q.isAdmin) {
      statusFilter = `l.status = $${p}`;
      params.push(s);
      p++;
    } else if (OWNER_STATUSES.includes(s) && q.ownerUserId) {
      // Owner can see their own non-public statuses. `ownerUserId` must be
      // derived from the verified JWT in the route handler (never from a query
      // parameter) — otherwise any anonymous visitor could read another user's
      // drafts/pending/blocked listings by passing ?userId=<victim>.
      statusFilter = `l.status = $${p} AND l.user_id = $${p + 1}`;
      params.push(s, q.ownerUserId);
      p += 2;
    } else if (PUBLIC_STATUSES.includes(s)) {
      statusFilter = `l.status = $${p}`;
      params.push(s);
      p++;
    }
    // else: non-public status without ownership → keep the public default
  }
  where.push(statusFilter);

  // Аукционы удалены из продукта: поле type у объявлений всегда 'regular',
  // поэтому фильтр по нему больше не принимается от клиента.
  where.push(`l.type = 'regular'`);

  // Товары, созданные внутри шопса, живут только в ленте шопсов —
  // в «Новых объявлениях», поиске и категориях им делать нечего.
  where.push(`l.is_shop_product = false`);

  // Paging
  const page = Math.max(1, parseInt(q.page, 10) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(q.limit, 10) || 20));
  const offset = (page - 1) * limit;

  const ORDER_BY = {
    new: `(l.promoted_until IS NOT NULL AND l.promoted_until > now()) DESC, l.created_at DESC, l.id DESC`,
    popular: 'l.views_count DESC, l.created_at DESC, l.id DESC',
    price_asc: 'l.price ASC, l.id DESC',
    price_desc: 'l.price DESC, l.id DESC',
  };
  const sortKey = String(q.sort || 'new');
  let orderBy = ORDER_BY[sortKey] || ORDER_BY.new;
  // Поиск без явной сортировки - сначала релевантные совпадения.
  if (searchRankParts.length && (sortKey === 'relevance' || sortKey === 'new')) {
    orderBy = `(${searchRankParts.join(' + ')}) DESC, ${orderBy}`;
  }
  // Параметр sortBy живёт только в ORDER BY. count-запрос обрезает ORDER BY,
  // поэтому его нужно исключить из параметров — иначе 500 "bind message
  // supplies N parameters, but query requires M".
  let orderByParamCount = 0;
  // Сортировка по характеристике, включённой администратором (is_sortable).
  const sortBy = String(q.sortBy || '');
  if (/^[a-z0-9_]{1,60}$/i.test(sortBy)) {
    const pAttr = p;
    params.push(sortBy);
    p++;
    orderByParamCount = 1;
    const sortDir = String(q.sortDir).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
    orderBy = `COALESCE((
      SELECT fv.value_number FROM listing_filter_values fv
      JOIN category_filters fd ON fd.id = fv.filter_id
      WHERE fv.listing_id = l.id AND fd.key = $${pAttr} AND fd.is_sortable = true
      ORDER BY fv.value_number LIMIT 1
    ), 0) ${sortDir}, l.created_at DESC, l.id DESC`;
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const sql = `${whereSql} ORDER BY ${orderBy} LIMIT $${p} OFFSET $${p + 1}`;
  params.push(limit, offset);

  return { sql, params, page, limit, orderByParamCount };
}

// Shared SELECT projection with related data.
const LISTING_SELECT = `
  SELECT
    l.id, l.title, l.slug, l.description, l.price, l.old_price, l.currency,
    l.city, l.district, l.images, l.status, l.phone, l.hide_phone,
    l.views_count, l.condition,
    -- Эффективные флаги: просроченная услуга не должна давать бейдж даже если
    -- cron ещё не успел сбросить колонку.
    CASE WHEN l.is_featured AND l.featured_until > now() THEN true ELSE false END AS is_featured,
    l.featured_until,
    CASE WHEN l.is_highlighted AND l.highlighted_until > now() THEN true ELSE false END AS is_highlighted,
    l.highlighted_until,
    CASE WHEN l.is_urgent AND l.urgent_until > now() THEN true ELSE false END AS is_urgent,
    l.urgent_until,
    l.created_at, l.updated_at,
    l.lat, l.lng,
    l.category_id, l.user_id, l.company_id, l.type, l.video_url, l.allow_trade,
    l.is_shop_product, l.promoted_until,
    -- Категория товара внутри компании (магазин). Имя догружаем LEFT JOIN,
    -- чтобы витрина и сжатые DTO показывали подпись без второго запроса.
    l.company_category_id, comp_cat.name AS company_category_name,
    -- Сценарий публикации: без этих колонок старое объявление открывалось бы
    -- в текущем сценарии категории, а не в том, под которым оно создавалось.
    l.scenario_key, l.scenario_version,
    c.id AS category_id_ref, c.name AS category_name, c.slug AS category_slug, c.icon AS category_icon,
    p.name AS user_name, p.phone AS user_phone, p.business_name, p.business_logo, p.role AS user_role,
    comp.name AS company_name, comp.slug AS company_slug, comp.logo AS company_logo,
    comp.rating AS company_rating,
    -- «Проверено» — только решение администратора, а не платная услуга.
    (comp.verification_status = 'approved') AS company_is_verified
  FROM listings l
  LEFT JOIN categories c ON c.id = l.category_id
  LEFT JOIN profiles p ON p.id = l.user_id
  LEFT JOIN companies comp ON comp.id = l.company_id
  LEFT JOIN company_categories comp_cat ON comp_cat.id = l.company_category_id
`;

// Respects the seller's `hide_phone` flag. The listing's own contact field
// (`l.phone`) is already honoured by the UI, but the seller PROFILE phone was
// selected unconditionally and shipped to every visitor — so ticking
// "hide my phone" hid nothing. Mask it for anyone but the owner/admin.
function maskListingPhones(rows, viewerId = null, isAdmin = false) {
  if (!Array.isArray(rows)) return rows;
  for (const r of rows) {
    if (!r.hide_phone) continue;
    if (isAdmin) continue;
    if (viewerId && r.user_id === viewerId) continue;
    // Скрываем ОБА телефона: и профильный, и контактный из объявления.
    // Раньше сервер полагался на UI, и телефон уходил любому, кто сделал
    // прямой запрос к API.
    r.user_phone = null;
    r.phone = null;
  }
  return rows;
}

// Count params (filters only, no paging).
function buildCountParams(q) {
  const { sql, params, orderByParamCount } = buildListingsQuery(q);
  // remove the last two paging params and any params used only in ORDER BY
  const countParams = params.slice(0, params.length - 2 - orderByParamCount);
  const baseSql = `SELECT COUNT(*)::int AS total FROM listings l ${sql}`.split('ORDER BY')[0];
  return { sql: baseSql, params: countParams };
}

// GET /api/listings — search with filters & pagination
router.get(
  '/',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const q = req.query;
    // Non-public listings are only ever scoped to the *authenticated* caller.
    // The `userId` query parameter is deliberately ignored for authorization
    // purposes — trusting it let anyone enumerate another user's drafts.
    const queryContext = {
      ...q,
      isAdmin: req.user?.role === 'admin',
      ownerUserId: req.user?.id,
      // Настройки умного поиска (кэшируются, при отсутствии миграции - дефолты).
      searchSettings: await getSearchSettings(),
      // Значения фильтров резолвятся в ID справочников один раз до построения
      // SQL: поиск идёт по стабильным идентификаторам, а не по тексту.
      resolvedFilters: await resolveSearchFilters(q.filters, {
        categoryRef: q.categorySlug || q.category || null,
      }),
    };
    const { sql, params } = buildListingsQuery(queryContext);
    const countParams = buildCountParams(queryContext);
    const countRes = await pool.query(countParams.sql, countParams.params);
    const count = countRes.rows[0].total;

    const result = await pool.query(`${LISTING_SELECT} ${sql}`, params);
    maskListingPhones(result.rows, req.user?.id ?? null, req.user?.role === 'admin');
    // Значения фильтров нужны для карточек в выдаче (цена/площадь/этаж и т.п.).
    // На 20 объявлениях это один запрос, а не 20.
    if (result.rows.length && result.rows.some((r) => r.category_id)) {
      await attachListingFilters(result.rows);
    }
    const page = Math.max(1, parseInt(q.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(q.limit, 10) || 20));
    res.json({
      listings: result.rows,
      total: count,
      page,
      limit,
      totalPages: Math.ceil(count / limit),
    });
  })
);

// Публичные ленты главной страницы кэшируются на 30 секунд: они запрашиваются
// при каждом заходе на сайт и меняются не чаще. Это заметно разгружает БД.
// These caches are shared by every visitor, so the phone is masked *before*
// caching (there is no per-viewer context here).
function cachedListings(key, query, params = []) {
  return asyncHandler(async (req, res) => {
    const cached = cache.get(key);
    if (cached) return res.json({ listings: cached });
    const { rows } = await pool.query(query, params);
    maskListingPhones(rows, null, false);
    // Характеристики (площадь, комнаты…) нужны карточкам на главной так же,
    // как и в каталоге — один запрос на всю ленту.
    await attachListingFilters(rows);
    cache.set(key, rows, TTL.SHORT);
    res.json({ listings: rows });
  });
}

// GET /api/listings/featured — VIP-карусель с честной ротацией.
// Кэш намеренно не используется: каждый заход сдвигает очередь, иначе при
// большом числе VIP показывались бы одни и те же объявления.
router.get(
  '/featured',
  asyncHandler(async (req, res) => {
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 12));
    const client = await pool.connect();
    let rows = [];
    try {
      await client.query('BEGIN');
      // NULLS FIRST: новые VIP и те, кого давно не показывали, идут первыми.
      // FOR UPDATE + SKIP LOCKED не даёт двум параллельным запросам выдать
      // одно и то же объявление дважды.
      ({ rows } = await client.query(
        `${LISTING_SELECT}
          WHERE l.type = 'regular' AND l.is_shop_product = false
            AND l.is_featured = true AND l.featured_until > now()
            AND l.status IN ('active','boosted')
          -- Взвешенная честная очередь: первым идёт минимальный «долг».
          -- Новые VIP получают меньший прирост долга, поэтому показываются
          -- чаще, но долг растёт у всех и старые тоже дождутся показа.
          ORDER BY l.featured_rotation_score ASC, l.created_at DESC
          LIMIT $1
          FOR UPDATE OF l SKIP LOCKED`,
        [limit]
      ));
      if (rows.length) {
        await client.query(
          `UPDATE listings l
              SET featured_rotation_score = l.featured_rotation_score
                    + 1.0 / CASE
                        WHEN now() - l.created_at <= interval '7 days' THEN 2.0
                        WHEN now() - l.created_at <= interval '30 days' THEN 1.5
                        ELSE 1.0
                      END,
                  featured_last_shown_at = now()
            WHERE l.id = ANY($1::uuid[])`,
          [rows.map((r) => r.id)]
        );
      }
      await client.query('COMMIT');
    } catch (e) {
      try { await client.query('ROLLBACK'); } catch { /* ignore */ }
      throw e;
    } finally {
      client.release();
    }
    if (rows.length > 1) {
      const shift = featuredDisplayCursor % rows.length;
      featuredDisplayCursor = (featuredDisplayCursor + 2) % rows.length;
      rows = [...rows.slice(shift), ...rows.slice(0, shift)];
    }
    maskListingPhones(rows, null, false);
    await attachListingFilters(rows);
    res.json({ listings: rows });
  })
);

// GET /api/listings/popular — only regular listings.
router.get(
  '/popular',
  cachedListings(
    'listings:popular',
    `${LISTING_SELECT} WHERE l.type = 'regular' AND l.is_shop_product = false
     AND l.status IN ('active','boosted')
     ORDER BY l.views_count DESC, l.created_at DESC LIMIT 12`
  )
);

// GET /api/listings/new — only regular listings.
router.get(
  '/new',
  cachedListings(
    'listings:new',
    `${LISTING_SELECT} WHERE l.type = 'regular' AND l.is_shop_product = false
     AND l.status IN ('active','boosted')
     ORDER BY l.created_at DESC LIMIT 12`
  )
);

// GET /api/listings/user/:userId — own listings (any status) for the owner/admin,
// public statuses only for everyone else.
router.get(
  '/user/:userId',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const isOwner = req.user && String(req.user.id) === req.params.userId;
    const isAdmin = req.user?.role === 'admin';
    if (!isUuid(String(req.params.userId))) return res.json({ listings: [] });
    const statusFilter = isOwner || isAdmin ? '' : ` AND l.status IN ('active','boosted')`;
    const { rows } = await pool.query(
      `${LISTING_SELECT} WHERE l.user_id = $1${statusFilter} ORDER BY l.created_at DESC`,
      [req.params.userId]
    );
    maskListingPhones(rows, req.user?.id ?? null, isAdmin);
    await attachListingFilters(rows);
    res.json({ listings: rows });
  })
);

// GET /api/listings/company/:companyId
router.get(
  '/company/:companyId',
  optionalAuth,
  asyncHandler(async (req, res) => {
    if (!isUuid(String(req.params.companyId))) return res.json({ listings: [] });
    const isAdmin = req.user?.role === 'admin';
    const { rows } = await pool.query(
      `${LISTING_SELECT} WHERE l.company_id = $1
       AND l.is_shop_product = false
       AND l.status IN ('active','boosted')
       ORDER BY l.created_at DESC`,
      [req.params.companyId]
    );
    maskListingPhones(rows, req.user?.id ?? null, isAdmin);
    await attachListingFilters(rows);
    res.json({ listings: rows });
  })
);

// GET /api/listings/:slug/similar — похожие объявления (MUST be before /:slug)
router.get('/:slug/similar', async (req, res) => {
  try {
    const { rows: base } = await pool.query(
      `SELECT id, category_id, city, price FROM listings WHERE slug = $1 AND status IN ('active','boosted') LIMIT 1`,
      [req.params.slug]
    );
    if (!base.length) return res.json([]);

    const { id, category_id, city, price } = base[0];

    const { rows } = await pool.query(
      `SELECT l.id, l.title, l.slug, l.price, l.currency, l.images, l.city, l.district,
              l.views_count, l.condition, l.is_featured, l.is_highlighted, l.is_urgent,
              l.created_at, l.type, l.allow_trade,
              c.name AS category_name, c.slug AS category_slug,
              p.name AS seller_name
       FROM listings l
       LEFT JOIN categories c ON c.id = l.category_id
       LEFT JOIN profiles p ON p.id = l.user_id
       WHERE l.id != $1
         AND l.status IN ('active','boosted')
         AND l.type = 'regular'
         AND (l.category_id = $2 OR l.city = $3)
       ORDER BY (CASE WHEN l.category_id = $2 AND l.city = $3 THEN 0
                      WHEN l.category_id = $2 THEN 1
                      ELSE 2 END),
                ABS(l.price - $4) ASC
       LIMIT 8`,
      [id, category_id, city, price]
    );
    res.json(rows);
  } catch (e) {
    console.error('[listings] similar:', e.message);
    res.json([]);
  }
});

// GET /api/listings/:slug — public statuses only, unless the visitor is the
// owner or an admin (pending/draft/blocked stay hidden from everyone else).
// GET /api/listings/:id/changes (auth) — история изменений объявления.
// Доступна владельцу (и модератору компании) либо администратору.
router.get(
  '/:id/changes',
  auth,
  asyncHandler(async (req, res) => {
    if (!isUuid(String(req.params.id))) return res.status(400).json({ error: 'Некорректный id' });
    const { listing, allowed } = await canModifyListing(
      req.params.id,
      req.user.id,
      req.user.role === 'admin'
    );
    if (!listing) return res.status(404).json({ error: 'Объявление не найдено' });
    if (!allowed) return res.status(403).json({ error: 'Нет прав' });
    const { rows } = await pool.query(
      `SELECT id, action, old_value, new_value, created_at
         FROM listing_changes
        WHERE listing_id = $1
        ORDER BY created_at DESC
        LIMIT 50`,
      [req.params.id]
    );
    res.json({ changes: rows });
  })
);

router.get(
  '/:slug',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `${LISTING_SELECT} WHERE l.slug = $1`,
      [req.params.slug]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Объявление не найдено' });
    const listing = rows[0];
    const isOwner = req.user && req.user.id === listing.user_id;
    const isAdmin = req.user?.role === 'admin';
    if (!isOwner && !isAdmin && !PUBLIC_STATUSES.includes(listing.status)) {
      return res.status(404).json({ error: 'Объявление не найдено' });
    }
    maskListingPhones([listing], req.user?.id ?? null, isAdmin);
    // Характеристики категории — без них форма редактирования открывалась
    // с пустыми «Параметрами», а карточка теряла площадь/комнаты/марку.
    await attachListingFilters([listing], { includeHidden: true, revealSensitive: !!(isOwner || isAdmin) });
    res.json({ listing });
  })
);

// GET /api/listings/by-id/:id — то же объявление, но по id. Использует
// мобильное приложение (там есть только id, слага нет). Возвращаем объект
// объявления напрямую — так ожидает мобильный клиент.
router.get(
  '/by-id/:id',
  optionalAuth,
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Объявление не найдено' });
    const { rows } = await pool.query(
      `${LISTING_SELECT} WHERE l.id = $1`,
      [req.params.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Объявление не найдено' });
    const listing = rows[0];
    const isOwner = req.user && req.user.id === listing.user_id;
    const isAdmin = req.user?.role === 'admin';
    if (!isOwner && !isAdmin && !PUBLIC_STATUSES.includes(listing.status)) {
      return res.status(404).json({ error: 'Объявление не найдено' });
    }
    maskListingPhones([listing], req.user?.id ?? null, isAdmin);
    await attachListingFilters([listing], { includeHidden: true, revealSensitive: !!(isOwner || isAdmin) });
    res.json(listing);
  })
);

/**
 * Право публиковать объявления от имени компании.
 * Владелец компании (companies.user_id, обратная совместимость) или участник
 * company_members с ролью owner / can_manage_listings. Возвращает роль в
 * компании или null, если пользователь к ней отношения не имеет.
 */
async function companyRoleFor(userId, companyId, db = pool) {
  const { rows: comp } = await db.query(
    'SELECT id, user_id, is_active, status FROM companies WHERE id = $1',
    [companyId]
  );
  const company = comp[0];
  if (!company) return null;
  if (company.user_id === userId) return 'owner';
  const { rows: mem } = await db.query(
    'SELECT role, can_manage_listings FROM company_members WHERE company_id = $1 AND user_id = $2',
    [companyId, userId]
  );
  const m = mem[0];
  if (!m) return null;
  if (m.role === 'owner' || m.can_manage_listings === true) return m.role;
  return null;
}

/**
 * Категория витрины, которую можно назначить объявлению компании.
 * Пустое значение = снять категорию. Иначе проверяем формат UUID и то,
 * что категория принадлежит ИМЕННО этой компании (иначе товар из магазина
 * A можно было бы «записать» в категорию магазина B).
 *
 * Экспортируется для теста: проверка — чистая бизнес-логика, её не нужно
 * поднимать HTTP-сервером, чтобы убедиться в корректности ограничения.
 */
export async function resolveCompanyCategoryForListing(categoryId, companyId, db = pool) {
  if (categoryId === null || categoryId === undefined || categoryId === '') return null;
  if (!isUuid(String(categoryId))) throw badRequest('Категория не найдена');
  const { rows } = await db.query(
    'SELECT id, company_id FROM company_categories WHERE id = $1',
    [categoryId]
  );
  if (!rows.length || rows[0].company_id !== companyId) {
    throw badRequest('Категория не принадлежит этой компании');
  }
  return categoryId;
}

/** Ошибка лимита тарифа: роут отдаёт 402 с подробностями для клиента. */
class ListingLimitError extends Error {
  constructor(payload) {
    super(payload.error);
    this.status = 402;
    this.publicMessage = payload.error;
    this.limitPayload = payload;
  }
}

/**
 * Лимит объявлений компании для категории. Вызывается ТОЛЬКО внутри
 * транзакции, сразу перед INSERT: строка компании блокируется FOR UPDATE,
 * поэтому параллельные публикации одной компании считаются по очереди
 * и не могут одновременно пройти проверку с устаревшим счётчиком.
 */
async function assertCompanyListingLimit(client, companyId, categoryId) {
  await client.query('SELECT id FROM companies WHERE id = $1 FOR UPDATE', [companyId]);

  // 1. Активный тариф (пакет или безлимит).
  const tariffRow = (await client.query(
    `SELECT ps.code, ps.listing_limit, cso.expires_at
       FROM company_service_orders cso
       JOIN paid_services ps ON ps.id = cso.service_id
      WHERE cso.company_id = $1
        AND cso.status = 'active'
        AND cso.expires_at > now()
        AND ps.code IN ('pkg_basic', 'pkg_advanced', 'pkg_premium', 'co_unlimited')
      ORDER BY cso.expires_at DESC
      LIMIT 1
      FOR UPDATE OF cso`,
    [companyId]
  )).rows[0];

  let limit = null; // null = безлимит
  if (tariffRow) {
    limit = tariffRow.listing_limit; // null = безлимит
  } else {
    // 2. Fallback: listing_limits (company target) для обратной совместимости.
    const limRow = (await client.query(
      'SELECT free_count FROM listing_limits WHERE category_id = $1 AND target = $2 AND is_active = true',
      [categoryId, 'company']
    )).rows[0];
    if (limRow) limit = limRow.free_count; // 0 или положительное число
    // Нет записи в listing_limits — безлимит по умолчанию.
  }

  if (limit === null) return;

  // Считаем в той же транзакции, что и вставка: блокировка компании выше
  // не даёт конкуренту изменить счётчик между COUNT и INSERT.
  const cnt = (await client.query(
    `SELECT count(*)::int AS cnt FROM listings
      WHERE company_id = $1 AND category_id = $2 AND status != 'draft'`,
    [companyId, categoryId]
  )).rows[0].cnt;

  if (cnt >= limit) {
    throw new ListingLimitError({
      error: `Достигнут лимит объявлений (${limit}) по вашему тарифу. Текущее использование: ${cnt}.`,
      need_payment: true,
      free_count: limit,
      used_count: cnt,
      reason: 'company_limit_reached',
    });
  }
}

// POST /api/listings (auth)
router.post(
  '/',
  auth,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const required = ['title'];
    for (const f of required) {
      if (!b[f]) return res.status(400).json({ error: `Поле ${f} обязательно` });
    }
    // Значения, которые стережёт CHECK в БД (condition, цена): не отправляем
    // пользователю 500 «Внутренняя ошибка сервера», а объясняем, что не так.
    const condition = ['', 'new', 'used'].includes(String(b.condition ?? ''))
      ? String(b.condition ?? '')
      : null;
    if (condition === null) return res.status(400).json({ error: 'Недопустимое значение поля «Состояние»' });
    const price = b.price === undefined || b.price === null || b.price === '' ? 0 : Number(b.price);
    if (!Number.isFinite(price) || price < 0) {
      return res.status(400).json({ error: 'Некорректная цена' });
    }
    const currency = ['RUB', 'USD', 'EUR'].includes(String(b.currency)) ? String(b.currency) : 'RUB';
    if (b.category_id && !isUuid(String(b.category_id))) {
      return res.status(400).json({ error: 'Категория не найдена' });
    }

    // ---- Company listing limits check (tariff-based) ----
    // Физические лица публикуют бесплатно и без ограничений.
    // Для компаний лимит определяется действующим тарифом и категорией.
    const categoryId = b.category_id || null;
    const isCompany = !!b.company_id;

    // Категория обязательна для компании: без неё лимит по тарифу
    // не проверить (раньше category_id можно было просто не прислать).
    if (isCompany && !categoryId) {
      return res.status(400).json({ error: 'Категория обязательна для объявления компании' });
    }

    // Проверка прав доступа к компании (только для компаний)
    if (isCompany) {
      const role = await companyRoleFor(req.user.id, b.company_id);
      if (!role) {
        return res.status(403).json({ error: 'Нет доступа к указанной компании' });
      }
    }
    // Лимит проверяем внутри транзакции перед INSERT — см. assertCompanyListingLimit.

    const slug = b.slug || (await uniqueSlug(pool, 'listings', b.title));
    // Новые объявления всегда отправляются на модерацию ('pending'),
    // а не публикуются сразу. Статус 'draft' разрешён только явно для черновиков.
    const status = b.status === 'draft' ? 'draft' : 'pending';
    // Аукционы удалены — все новые объявления имеют type='regular'.
    const type = 'regular';
    // Всё создание идёт одной транзакцией: объявление, значения фильтров и
    // (для шопсов) проверка владельца магазина. Раньше INSERT содержал 19
    // значений при 18 плейсхолдерах — создание объявления падало с 500
    // «bind message supplies 19 parameters, but prepared statement "" requires 18».
    const client = await pool.connect();
    let rows;
    let savedFilters = false;
    let isShopProduct = false;
    try {
      await client.query('BEGIN');

      // Товар создаётся внутри шопса — живёт только в ленте шопсов. В общий
      // каталог он не попадает (см. `is_shop_product = false` в подборе).
      isShopProduct = b.is_shop_product === true;
      if (isShopProduct && isCompany) {
        // Личные шопы (individual) разрешены без компании
        try {
          const { rows: shop } = await client.query(
            `SELECT id FROM shops WHERE company_id = $1 LIMIT 1`,
            [b.company_id]
          );
          if (!shop.length) throw forbidden('У компании нет магазина');
        } catch (e) {
          if (!(e.message && e.message.includes('does not exist'))) {
            throw e;
          }
        }
      }

      // Повторная проверка лимита НЕпосредственно перед INSERT, на том же
      // клиенте и в той же транзакции: счётчик и вставка неразрывны.
      if (isCompany) {
        await assertCompanyListingLimit(client, b.company_id, categoryId);
      }

      ({ rows } = await client.query(
        `INSERT INTO listings
          (title, slug, description, price, currency, category_id, city, district,
           images, status, user_id, phone, hide_phone, condition, company_id, type, video_url,
           allow_trade, is_shop_product, lat, lng, scenario_key, scenario_version, old_price)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)
         RETURNING *`,
        [
          b.title,
          slug,
          b.description || '',
          price,
          currency,
          b.category_id || null,
          b.city || '',
          b.district || null,
          JSON.stringify(Array.isArray(b.images) ? b.images : []),
          status,
          req.user.id,
          b.phone || '',
          b.hide_phone || false,
          condition,
          b.company_id || null,
          type,
          // video_url объявлен как NOT NULL DEFAULT '' — передавать сюда null
          // нельзя, иначе создание объявления падало с 500
          // «null value in column "video_url" ... violates not-null constraint».
          b.video_url || '',
          // Торг выбирается продавцом явным флагом, а не выводится
          // из нулевой цены: «цена 0» и «готов торговаться» — разные вещи.
          !!b.allow_trade,
          isShopProduct,
          // Координаты карты (опциональны) — приходят из формы/парсера.
          Number.isFinite(Number(b.lat)) && b.lat !== null && b.lat !== '' ? Number(b.lat) : null,
          Number.isFinite(Number(b.lng)) && b.lng !== null && b.lng !== '' ? Number(b.lng) : null,
          // Сценарий публикации: ключ и версия нужны, чтобы старое объявление
          // открывалось в том же сценарии даже после выхода новой версии.
          b.scenario_key || null,
          b.scenario_version != null && Number.isFinite(Number(b.scenario_version))
            ? Number(b.scenario_version) : null,
          // Старая цена имеет смысл только если она больше текущей.
          b.old_price != null && b.old_price !== '' && Number.isFinite(Number(b.old_price)) && Number(b.old_price) > price
            ? Number(b.old_price) : null,
        ]
      ));

      // Кредиты бустов из пакетов применяются к новому объявлению сразу,
      // в той же транзакции: неиспользованные на момент покупки пакета бусты
      // не пропадают, а ждут следующей публикации.
      if (!isShopProduct && !isCompany) {
        await applyBoostCreditsToListings(client, req.user.id, rows[0].id);
      }

      // Фильтры категории (площадь, этаж, марка и т.п.) — отдельной таблицей,
      // потому что набор полей у каждой категории свой. Внутри транзакции:
      // если фильтры не записались, объявление откатывается целиком, а не
      // остаётся «сохранённым без характеристик».
      if (categoryId) {
        // Черновик можно сохранить незаполненным; публикация — нет.
        // Строгая проверка работает на той же схеме, что и мастер.
        await saveListingFilterValues(rows[0].id, categoryId, b.filters, client, status === 'pending', {
          scenarioKey: b.scenario_key,
          scenarioVersion: b.scenario_version,
        });
        savedFilters = true;
      }
      await client.query('COMMIT');
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        /* ignore */
      }
      if (err instanceof ListingLimitError) {
        return res.status(402).json(err.limitPayload);
      }
      throw err;
    } finally {
      client.release();
    }

    // Notify admins when a listing goes to moderation. Уведомление не должно
    // ронять публикацию объявления, если БД/канал недоступны.
    if (['pending', 'draft'].includes(status)) {
      sendAdminNotifications({
        type: 'moderation_needed',
        title: isShopProduct ? 'Новый товар шопса на модерации' : 'Новое объявление на модерации',
        message: isShopProduct ? `«${b.title}» ожидает проверки (шопс)` : `«${b.title}» ожидает проверки`,
        link: '/admin/ads',
      }).catch((e) => console.error('[listings] admin notification:', e.message));
    }
    await attachListingFilters(rows);
    res.status(201).json({ listing: rows[0] });
  })
);

// Helper to check ownership / moderation rights.
// Помимо владельца объявления (listing.user_id) и админа, право изменять/удалять
// объявление имеет модератор компании, которой принадлежит listing.company_id
// (роль owner или moderator с флагом can_manage_listings). Модератор компании A
// не может трогать объявления компании B (проверка по company_id).
async function canModifyListing(listingId, userId, isAdmin) {
  // Невалидный UUID ронял запрос в Postgres (22P02) — теперь это честный 404.
  if (!isUuid(String(listingId))) return { listing: null };
  const { rows } = await pool.query('SELECT * FROM listings WHERE id = $1', [listingId]);
  if (rows.length === 0) return { listing: null };
  const listing = rows[0];
  if (isAdmin) return { listing, allowed: true };

  // Операторы сюда больше не допускаются: у них есть отдельные
  // moderation-маршруты с проверкой прав (listings.moderate/delete).
  // Раньше любой operator мог полностью переписать или удалить чужое
  // объявление через этот роут.

  // Прямой владелец объявления.
  if (listing.user_id === userId) return { listing, allowed: true };

  // Объявление принадлежит компании — проверяем членство текущего пользователя.
  if (listing.company_id) {
    const role = await companyRoleFor(userId, listing.company_id);
    if (role) return { listing, allowed: true };
  }

  return { listing, allowed: false };
}

// PATCH /api/listings/:id (owner/admin)
router.patch(
  '/:id',
  auth,
  asyncHandler(async (req, res) => {
    const { listing, allowed } = await canModifyListing(
      req.params.id,
      req.user.id,
      req.user.role === 'admin'
    );
    if (!listing) return res.status(404).json({ error: 'Объявление не найдено' });
    if (!allowed) return res.status(403).json({ error: 'Нет прав на изменение' });

    const b = req.body || {};

    // Moderation guard: владелец может сохранить черновик (draft), отправить
    // на модерацию (pending) и отметить продажу (completed). 'active' требует
    // модерации, 'blocked' — только админ, 'boosted' — только платный код
    // покупки услуги (userServices.js) или админ/оператор. Раньше владелец мог
    // выставить 'boosted' и получить публикацию без модерации и без оплаты.
    let newStatus = listing.status;
    if (b.status !== undefined && b.status !== null) {
      const requested = String(b.status);
      if (!ALL_STATUSES.includes(requested)) {
        return res.status(400).json({ error: 'Недопустимый статус объявления' });
      }
      if (requested !== listing.status) {
        const isPrivileged = req.user.role === 'admin' || req.user.role === 'operator';
        if (isPrivileged || OWNER_WRITABLE_STATUSES.includes(requested)) {
          newStatus = requested;
        } else if (requested === 'boosted') {
          return res.status(403).json({ error: 'Статус «boosted» выставляется только после оплаты услуги или администратором' });
        } else {
          return res.status(403).json({ error: 'Нельзя изменить статус без модерации' });
        }
      }
    }

    // Редактирование существующего объявления. Владелец не может «опубликовать
    // в обход модерации»: если статус не запрошен явно, то правка контента
    // отправляет объявление обратно на проверку (pending), а черновик остаётся
    // черновиком. Админ/оператор статус не трогают.
    const isContentEdit = ['title', 'description', 'images', 'category_id', 'price', 'old_price', 'filters', 'video_url']
      .some((k) => b[k] !== undefined);
    if (
      b.status === undefined &&
      isContentEdit &&
      req.user.role !== 'admin' &&
      req.user.role !== 'operator' &&
      ['active', 'boosted', 'blocked', 'rejected'].includes(newStatus)
    ) {
      // Опубликованное объявление после правки контента снова проходит
      // проверку: иначе можно было опубликовать безобидный текст, дождаться
      // active и заменить его на что угодно в обход модерации.
      newStatus = 'pending';
    }

    let imagesVal = listing.images;
    if (b.images !== undefined && b.images !== null) {
      if (typeof b.images === 'string') {
        try { imagesVal = JSON.parse(b.images); } catch { imagesVal = b.images; }
      } else {
        imagesVal = b.images;
      }
    }
    if (!Array.isArray(imagesVal)) imagesVal = [];

    // Новую категорию принимаем только существующую: иначе FK-ошибка 22P02/23503
    // возвращалась как 500, а форма показывала «Не удалось сохранить».
    let nextCategoryId = b.category_id === undefined ? listing.category_id : b.category_id;
    if (nextCategoryId === '' || nextCategoryId === null) nextCategoryId = null;
    if (nextCategoryId && !isUuid(String(nextCategoryId))) {
      return res.status(400).json({ error: 'Категория не найдена' });
    }

    // Смена компании: объявление нельзя «перекинуть» на чужую компанию.
    let nextCompanyId = b.company_id === undefined ? listing.company_id : b.company_id;
    if (nextCompanyId === '' || nextCompanyId === null) nextCompanyId = null;
    if (nextCompanyId !== listing.company_id) {
      if (req.user.role !== 'admin' && nextCompanyId) {
        const role = await companyRoleFor(req.user.id, nextCompanyId);
        if (!role) {
          return res.status(403).json({ error: 'Нет прав публиковать от имени этой компании' });
        }
      }
    }

    const nextCondition = b.condition === undefined || b.condition === null
      ? (listing.condition ?? '')
      : String(b.condition);
    if (!['', 'new', 'used'].includes(nextCondition)) {
      return res.status(400).json({ error: 'Недопустимое значение поля «Состояние»' });
    }
    const nextPrice = b.price === undefined || b.price === null || b.price === ''
      ? Number(listing.price)
      : Number(b.price);
    if (!Number.isFinite(nextPrice) || nextPrice < 0) {
      return res.status(400).json({ error: 'Некорректная цена' });
    }
    // Старая цена: необязательна, хранится только если больше текущей.
    let nextOldPrice = b.old_price === undefined ? listing.old_price : b.old_price;
    if (nextOldPrice === '' || nextOldPrice === null) nextOldPrice = null;
    else {
      nextOldPrice = Number(nextOldPrice);
      if (!Number.isFinite(nextOldPrice) || nextOldPrice < 0) {
        return res.status(400).json({ error: 'Некорректная старая цена' });
      }
      if (nextOldPrice <= nextPrice) nextOldPrice = null;
    }
    // Товар магазина остаётся товаром магазина: переводить его в общий каталог
    // через правку может только админ. Иначе модератор компании «вытащил» бы
    // товар из ленты шопсов в поиск.
    let nextShopFlag = listing.is_shop_product;
    if (b.is_shop_product !== undefined && b.is_shop_product !== null && req.user.role === 'admin') {
      nextShopFlag = b.is_shop_product === true;
    }
    if ((b.title ?? listing.title) === null || String(b.title ?? listing.title).trim() === '') {
      return res.status(400).json({ error: 'Название объявления обязательно' });
    }

    const fields = {
      title: b.title ?? listing.title,
      description: b.description ?? listing.description,
      price: nextPrice,
      old_price: nextOldPrice,
      currency: b.currency ?? listing.currency,
      category_id: nextCategoryId,
      city: b.city ?? listing.city,
      district: b.district ?? listing.district,
      images: JSON.stringify(imagesVal),
      status: newStatus,
      phone: b.phone ?? listing.phone,
      hide_phone: b.hide_phone ?? listing.hide_phone,
      condition: nextCondition,
      company_id: nextCompanyId,
      // `type` больше не меняется: аукционы удалены из продукта.
      type: 'regular',
      video_url: b.video_url === undefined ? listing.video_url : (b.video_url || ''),
      allow_trade: b.allow_trade ?? listing.allow_trade,
      is_shop_product: nextShopFlag,
      scenario_key: b.scenario_key === undefined ? listing.scenario_key : (b.scenario_key || null),
      scenario_version: b.scenario_version === undefined
        ? listing.scenario_version
        : (b.scenario_version == null || !Number.isFinite(Number(b.scenario_version))
          ? null : Number(b.scenario_version)),
    };

    // Одна транзакция: поля объявления + значения фильтров. Если, например,
    // набор характеристик не записался, объявление не должно остаться
    // «наполовину отредактированным».
    const client = await pool.connect();
    let rows;
    try {
      await client.query('BEGIN');
      ({ rows } = await client.query(
        `UPDATE listings SET
           title=$1, description=$2, price=$3, currency=$4, category_id=$5,
           city=$6, district=$7, images=$8, status=$9, phone=$10, hide_phone=$11,
           condition=$12, company_id=$13, type=$14, video_url=$15, allow_trade=$16,
           is_shop_product=$17, scenario_key=$19, scenario_version=$20,
           old_price=$21
         WHERE id=$18 RETURNING *`,
        [
          fields.title, fields.description, fields.price, fields.currency, fields.category_id,
          fields.city, fields.district, fields.images, fields.status, fields.phone,
          fields.hide_phone, fields.condition, fields.company_id, fields.type, fields.video_url,
          fields.allow_trade, fields.is_shop_product, req.params.id,
          fields.scenario_key, fields.scenario_version, fields.old_price,
        ]
      ));
      // Пришли filters — перезаписываем значения для категории объявления.
      // Если сменили категорию, старые фильтры удаляются: они принадлежали
      // прежней категории и в новой meaningless (квартиры -> телефоны).
      if (b.filters !== undefined) {
        const publishing = ['pending', 'active', 'boosted'].includes(String(fields.status));
        await saveListingFilterValues(req.params.id, fields.category_id, b.filters, client, publishing, {
          scenarioKey: fields.scenario_key,
          scenarioVersion: fields.scenario_version,
        });
      }
      await client.query('COMMIT');
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        /* ignore */
      }
      throw err;
    } finally {
      client.release();
    }

    await attachListingFilters(rows);
    // История изменений: цена и статус (видна владельцу/админу).
    // Пишется после коммита и не влияет на ответ, если журнал недоступен.
    const updated = rows[0];
    if (Number(listing.price) !== Number(updated.price)) {
      pool.query(
        `INSERT INTO listing_changes (listing_id, actor_id, action, old_value, new_value)
         VALUES ($1, $2, 'price', $3, $4)`,
        [updated.id, req.user.id, JSON.stringify({ price: listing.price }), JSON.stringify({ price: updated.price })]
      ).catch(() => {});
    }
    if (listing.status !== updated.status) {
      pool.query(
        `INSERT INTO listing_changes (listing_id, actor_id, action, old_value, new_value)
         VALUES ($1, $2, 'status', $3, $4)`,
        [updated.id, req.user.id, JSON.stringify({ status: listing.status }), JSON.stringify({ status: updated.status })]
      ).catch(() => {});
    }
    // Владелец отправил объявление/товар на модерацию (pending) — уведомляем админов.
    if (
      newStatus === 'pending' &&
      listing.status !== 'pending' &&
      req.user.role !== 'admin' &&
      req.user.role !== 'operator'
    ) {
      sendAdminNotifications({
        type: 'moderation_needed',
        title: nextShopFlag ? 'Товар шопса на модерации' : 'Объявление на модерации',
        message: `«${fields.title}» ожидает проверки`,
        link: '/admin/ads',
      }).catch((e) => console.error('[listings] admin notification (patch):', e.message));
    }
    res.json({ listing: rows[0] });
  })
);

// PATCH /api/listings/:id/company-category (владелец объявления/компании)
// Назначить товар внутренней категории магазина или снять категорию
// (company_category_id: null). Категория из другой компании не принимается.
router.patch(
  '/:id/company-category',
  auth,
  asyncHandler(async (req, res) => {
    const { listing, allowed } = await canModifyListing(
      req.params.id,
      req.user.id,
      req.user.role === 'admin'
    );
    if (!listing) return res.status(404).json({ error: 'Объявление не найдено' });
    if (!allowed) return res.status(403).json({ error: 'Нет прав на изменение' });
    if (!listing.company_id) {
      return res.status(400).json({ error: 'Объявление не принадлежит компании' });
    }

    const raw = req.body?.company_category_id;
    let categoryId;
    try {
      categoryId = await resolveCompanyCategoryForListing(raw, listing.company_id);
    } catch (err) {
      if (err.status === 400 && err.publicMessage) {
        return res.status(400).json({ error: err.publicMessage });
      }
      throw err;
    }

    await pool.query(
      'UPDATE listings SET company_category_id = $1 WHERE id = $2',
      [categoryId, listing.id]
    );
    // Возвращаем объявление через общий SELECT — сразу с подписью категории.
    const { rows } = await pool.query(`${LISTING_SELECT} WHERE l.id = $1`, [listing.id]);
    res.json({ listing: rows[0] });
  })
);

// DELETE /api/listings/:id (owner/admin)
router.delete(
  '/:id',
  auth,
  asyncHandler(async (req, res) => {
    const { listing, allowed } = await canModifyListing(
      req.params.id,
      req.user.id,
      req.user.role === 'admin'
    );
    if (!listing) return res.status(404).json({ error: 'Объявление не найдено' });
    if (!allowed) return res.status(403).json({ error: 'Нет прав на удаление' });
    await pool.query('DELETE FROM listings WHERE id = $1', [req.params.id]);
    res.json({ message: 'Объявление удалено' });
  })
);

// POST /api/listings/:id/views — честный уникальный просмотр.
// Уникальность: авторизованный посетитель — по profile_id, гость — по хэшу IP;
// один и тот же посетитель учитывается не чаще раза в день на объявление.
// Владелец объявления свои просмотры не накручивает.
router.post(
  '/:id/views',
  optionalAuth,
  asyncHandler(async (req, res) => {
    if (!isUuid(String(req.params.id))) return res.status(404).json({ error: 'Объявление не найдено' });
    const { rows: found } = await pool.query('SELECT user_id, views_count FROM listings WHERE id = $1', [
      req.params.id,
    ]);
    if (!found.length) return res.status(404).json({ error: 'Объявление не найдено' });
    if (req.user && req.user.id === found[0].user_id) {
      return res.json({ views_count: found[0].views_count ?? 0 });
    }

    const viewerIp = req.ip || req.socket.remoteAddress || null;
    const viewerKey = req.user
      ? `u:${req.user.id}`
      : viewerIp
        ? `ip:${createHash('sha1').update(String(viewerIp)).digest('hex')}`
        : null;
    let isNew = false;
    if (viewerKey) {
      const inserted = await pool.query(
        `INSERT INTO listing_views (listing_id, viewer_id, viewer_ip, viewer_key, viewed_on)
         SELECT $1::uuid, $2, $3::inet, $4, CURRENT_DATE
          WHERE EXISTS (SELECT 1 FROM listings WHERE id = $1::uuid)
         ON CONFLICT (listing_id, viewer_key, viewed_on) DO NOTHING
         RETURNING id`,
        [req.params.id, req.user?.id ?? null, viewerIp, viewerKey]
      );
      isNew = inserted.rows.length > 0;
    }
    // Инкремент только если это действительно новый уникальный просмотр.
    if (isNew) {
      await pool.query('SELECT increment_listing_views($1)', [req.params.id]);
    }
    const { rows } = await pool.query('SELECT views_count FROM listings WHERE id = $1', [
      req.params.id,
    ]);
    res.json({ views_count: rows[0]?.views_count ?? 0 });
  })
);

// POST /api/listings/:id/promote (auth) — apply a promotion
router.post(
  '/:id/promote',
  auth,
  asyncHandler(async (req, res) => {
    const { listing, allowed } = await canModifyListing(
      req.params.id,
      req.user.id,
      req.user.role === 'admin'
    );
    if (!listing) return res.status(404).json({ error: 'Объявление не найдено' });
    if (!allowed) return res.status(403).json({ error: 'Нет прав' });

    // Продвижение теперь через paid_services + user_service_orders
    // Этот маршрут доступен для обратной совместимости
    res.status(200).json({ message: 'Используйте /api/services для покупки услуг', listing_id: listing.id });
  })
);

// Общая проекция объявлений и утилиты переиспользуются витриной компании
// (server/routes/companies.js) и лентой шопсов — чтобы не отклоняться от
// эффективных флагов и сжатых DTO.
export { LISTING_SELECT, maskListingPhones, attachListingFilters };

export default router;
