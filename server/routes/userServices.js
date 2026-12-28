import { Router } from 'express';
import pool from '../db.js';
import { badRequest, HttpError } from '../errors.js';
import { auth, asyncHandler } from '../auth.js';
import { createNotification, sendAdminNotifications } from '../notifications.js';
import { deductBalance } from '../balance.js';
import { consumePromoDiscountTx } from '../promos.js';
import { isShopDomainsEnabled } from '../shopDomainsEnabled.js';
import { applyCompanyBoostToListing } from '../boosts.js';

const router = Router();

function insufficientFunds(needed, balance) {
  const message = `Недостаточно средств. Нужно ${needed} ₽, на балансе ${balance} ₽`;
  const e = new Error(message);
  e.status = 400;
  // Глобальный обработчик ошибок отдаёт клиенту только publicMessage,
  // иначе пользователь видел безликое «Некорректный запрос».
  e.publicMessage = message;
  return e;
}

/**
 * Публичная сериализация компании: бейдж is_verified = true только когда
 * админ реально одобрил заявку. Старая колонка is_verified игнорируется.
 * (Локальная копия хелпера из companies.js — без импорта, чтобы не создать
 * цикл companies -> listings -> userServices -> companies.)
 */
export function serializeServiceCompanyVerification(row) {
  if (row && Object.prototype.hasOwnProperty.call(row, 'verification_status')) {
    row.is_verified = row.verification_status === 'approved';
  }
  return row;
}

// Коды платных услуг, которые раньше «навсегда» выставляли флаги companies.
// Источник истины — активный заказ с expires_at > now(), а не колонка.
const VERIFIED_SERVICE_CODES = ['co_verified', 'verified_seller'];
const PREMIUM_SERVICE_CODES = ['co_premium_vitrina', 'premium_showcase', 'co_vip_magazine'];

/**
 * Состав пакетов. Пакеты дают реальные дочерние заказы (price = 0,
 * parent_order_id = заказ пакета), иначе обещанные на /pricing привилегии
 * остаются маркетинговым текстом. Поштучные услуги компаний (target =
 * 'company') из продажи убраны, но остаются в paid_services как внутренние
 * услуги состава пакетов.
 */
const PACKAGE_COMPANY_SERVICES = {
  pkg_basic: ['co_verified'],
  pkg_advanced: ['co_verified', 'co_vip_magazine', 'co_unlimited', 'co_seo', 'co_ai_bot', 'co_shop_promo'],
  pkg_premium: [
    'co_verified', 'co_vip_magazine', 'co_unlimited', 'co_seo', 'co_ai_bot', 'co_shop_promo',
    'co_premium_vitrina', 'co_analytics',
  ],
};
const PACKAGE_USER_BOOSTS = {
  pkg_basic: { bump: 2, highlight: 3 },
  pkg_advanced: { bump: 2, highlight: 3 },
  // VIP-магазин — это уровень витрины (co_vip_magazine), а не VIP-объявления.
  pkg_premium: { bump: 2, highlight: 3 },
};
// Пакеты, которым нужна SEO-ссылка (slug вводится при покупке/продлении).
const PACKAGE_WITH_SEO = new Set(['pkg_advanced', 'pkg_premium']);
const COMPANY_PACKAGE_CODES = new Set(Object.keys(PACKAGE_COMPANY_SERVICES));

// Колонка срока для каждой boost-услуги объявления. Названия колонок берутся
// только из этого словаря и никогда из пользовательского ввода.
const BOOST_UNTIL_COLUMN = {
  vip: 'featured_until',
  bump: 'promoted_until',
  highlight: 'highlighted_until',
  urgent: 'urgent_until',
};

// Зарезервированные поддомены — нельзя отдать магазинам.
const RESERVED_SUBDOMAINS = new Set([
  'www', 'api', 'admin', 'operator', 'support', 'mail', 'smtp', 'ftp', 'ssl',
  'shop', 'shops', 'store', 'stores', 'catalog', 'search', 'forum', 'blog',
  'static', 'assets', 'uploads', 'cdn', 'media', 'img', 'js', 'css',
  'payment', 'payments', 'webhook', 'webhooks', 'auth', 'login', 'signin',
  'signup', 'dashboard', 'install', 'dev', 'test', 'staging', 'beta',
]);

function normalizeSubdomain(raw) {
  const v = String(raw ?? '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{1,30}$/.test(v)) return null;
  if (v.endsWith('-') || v.includes('--')) return null;
  if (RESERVED_SUBDOMAINS.has(v)) return null;
  return v;
}

function cleanDomainLabel(name) {
  return String(name ?? '').toLowerCase().replace(/\.okiok\.ru\.?$/, '').trim();
}


/**
 * Идемпотентная очистка устаревших флагов companies (для cron/админки).
 * Трогаем только флаги, которые действительно выставлялись покупкой:
 * есть заказ соответствующей услуги, но нет ни одного активного.
 * Ручная проверка администратора (нет заказов вообще) не сбрасывается.
 */
export async function resetExpiredCompanyServiceFlags(db = pool) {
  const verified = await db.query(
    `UPDATE companies c SET is_verified = false
      WHERE c.is_verified = true
        -- Реальная проверка админом не сбрасывается истёкшей платной услугой.
        AND COALESCE(c.verification_status, 'none') <> 'approved'
        AND EXISTS (
          SELECT 1 FROM company_service_orders o
          JOIN paid_services s ON s.id = o.service_id
          WHERE o.company_id = c.id AND s.code = ANY($1::text[])
        )
        AND NOT EXISTS (
          SELECT 1 FROM company_service_orders o
          JOIN paid_services s ON s.id = o.service_id
          WHERE o.company_id = c.id AND s.code = ANY($1::text[])
            AND o.status = 'active' AND o.expires_at > now()
        )`,
    [VERIFIED_SERVICE_CODES]
  );
  const premium = await db.query(
    `UPDATE companies c SET is_premium = false
      WHERE c.is_premium = true
        AND EXISTS (
          SELECT 1 FROM company_service_orders o
          JOIN paid_services s ON s.id = o.service_id
          WHERE o.company_id = c.id AND s.code = ANY($1::text[])
        )
        AND NOT EXISTS (
          SELECT 1 FROM company_service_orders o
          JOIN paid_services s ON s.id = o.service_id
          WHERE o.company_id = c.id AND s.code = ANY($1::text[])
            AND o.status = 'active' AND o.expires_at > now()
        )`,
    [PREMIUM_SERVICE_CODES]
  );
  return { verified: verified.rowCount, premium: premium.rowCount };
}

/**
 * Активировать состав пакета в той же транзакции, что и покупка пакета:
 * при откате покупки не остаётся «бесплатных» услуг.
 *
 * - Дочерние услуги компании: price = 0, parent_order_id = заказ пакета.
 * - Активный дочерний/легаси заказ той же услуги не дублируется: срок
 *   продлевается через GREATEST(existing, packageExpiresAt), легаси
 *   привязывается к пакету (COALESCE(parent_order_id, parentOrderId)).
 * - co_seo получает slug пакета, co_verified — ускоренную проверку,
 *   co_shop_promo — размещение в блоке «Шопы» до срока пакета.
 * - Бусты: сначала активные объявления компании (company_boosts + флаги
 *   объявления), остаток — активные личные объявления владельца, а
 *   неиспользованное — кредиты с listing_id = NULL.
 */
export async function activatePackageContents(client, {
  packageCode, companyId, userId, parentOrderId = null, expiresAt, cleanSlug = null,
}) {
  for (const code of PACKAGE_COMPANY_SERVICES[packageCode] || []) {
    const svc = (await client.query(
      'SELECT id FROM paid_services WHERE code = $1', [code]
    )).rows[0];
    if (!svc) continue;

    // Просроченные, но ещё числящиеся active строки закрываем, чтобы не копить дубли.
    await client.query(
      `UPDATE company_service_orders
          SET status = 'expired', updated_at = now()
        WHERE company_id = $1 AND service_id = $2
          AND status = 'active' AND expires_at <= now()`,
      [companyId, svc.id]
    );

    const active = (await client.query(
      `SELECT id FROM company_service_orders
        WHERE company_id = $1 AND service_id = $2
          AND status = 'active' AND expires_at > now()
        ORDER BY expires_at DESC LIMIT 1 FOR UPDATE`,
      [companyId, svc.id]
    )).rows[0];

    if (active) {
      await client.query(
        `UPDATE company_service_orders
            SET expires_at = GREATEST(expires_at, $2),
                parent_order_id = COALESCE(parent_order_id, $3),
                seo_slug = CASE WHEN $4::text IS NOT NULL THEN $4 ELSE seo_slug END,
                verification_fast_track = CASE WHEN $5 THEN true ELSE verification_fast_track END,
                updated_at = now()
          WHERE id = $1`,
        [active.id, expiresAt, parentOrderId, code === 'co_seo' ? cleanSlug : null, code === 'co_verified']
      );
    } else {
      await client.query(
        `INSERT INTO company_service_orders
           (company_id, service_id, profile_id, parent_order_id, status, price,
            starts_at, expires_at, seo_slug, verification_fast_track)
         VALUES ($1, $2, $3, $4, 'active', 0, now(), $5, $6, $7)`,
        [
          companyId,
          svc.id,
          userId,
          parentOrderId,
          expiresAt,
          code === 'co_seo' ? cleanSlug : null,
          code === 'co_verified',
        ]
      );
    }

    // Реклама магазина на главной: upsert до срока пакета, без повторного
    // прибавления durationDays (иначе каждое продление давало бы лишние дни).
    if (code === 'co_shop_promo') {
      await client.query(
        `INSERT INTO company_shop_promotions
           (company_id, order_id, user_id, starts_at, expires_at, status)
         VALUES ($1, $2, $3, now(), $4, 'active')
         ON CONFLICT (company_id) DO UPDATE SET
           order_id = EXCLUDED.order_id,
           user_id = EXCLUDED.user_id,
           starts_at = LEAST(company_shop_promotions.starts_at, EXCLUDED.starts_at),
           expires_at = GREATEST(company_shop_promotions.expires_at, EXCLUDED.expires_at),
           status = 'active',
           updated_at = now()`,
        [companyId, parentOrderId, userId, expiresAt]
      );
    }
  }

  for (const [code, count] of Object.entries(PACKAGE_USER_BOOSTS[packageCode] || {})) {
    const svc = (await client.query(
      'SELECT id FROM paid_services WHERE code = $1 AND is_active = true', [code]
    )).rows[0];
    if (!svc) continue;

    let remaining = count;

    // 1) Активные объявления компании: компанейский буст + флаги объявления.
    if (code === 'bump' || code === 'highlight') {
      const boostType = code === 'bump' ? 'top' : 'highlight';
      const companyListings = (await client.query(
        `SELECT id FROM listings
          WHERE company_id = $1 AND status IN ('active', 'boosted')
          ORDER BY created_at DESC LIMIT $2`,
        [companyId, remaining]
      )).rows;
      for (const listing of companyListings) {
        await client.query(
          `INSERT INTO company_boosts (listing_id, company_id, boost_type, expires_at, is_active)
           VALUES ($1, $2, $3, $4, true)
           ON CONFLICT (listing_id, boost_type) WHERE is_active = true DO UPDATE SET
             expires_at = GREATEST(company_boosts.expires_at, EXCLUDED.expires_at)`,
          [listing.id, companyId, boostType, expiresAt]
        );
        // company_boosts сам по себе не отображается — дублируем на флаги объявления.
        await applyCompanyBoostToListing(client, { listingId: listing.id, boostType, expiresAt });
        remaining -= 1;
      }
    }

    // 2) Остаток — к активным личным объявлениям владельца компании.
    if (remaining > 0) {
      const targets = (await client.query(
        `SELECT id FROM listings
          WHERE user_id = $1 AND company_id IS NULL
            AND status IN ('active', 'boosted')
          ORDER BY created_at DESC LIMIT $2`,
        [userId, remaining]
      )).rows;
      for (const listing of targets) {
        await client.query(
          `INSERT INTO user_service_orders
             (user_id, service_id, listing_id, status, price, starts_at, expires_at)
           VALUES ($1, $2, $3, 'active', 0, now(), $4)`,
          [userId, svc.id, listing.id, expiresAt]
        );
        await applyBoostEffect(client, code, listing.id, expiresAt);
        remaining -= 1;
      }
    }

    // 3) Неиспользованный остаток — личные кредиты (listing_id = NULL):
    //    применятся автоматически к следующим новым объявлениям владельца.
    for (let i = 0; i < remaining; i += 1) {
      await client.query(
        `INSERT INTO user_service_orders
           (user_id, service_id, listing_id, status, price, starts_at, expires_at)
         VALUES ($1, $2, NULL, 'active', 0, now(), $3)`,
        [userId, svc.id, expiresAt]
      );
    }
  }
}

/** Проверка и нормализация SEO slug (латиница, цифры, дефис; минимум 3 символа). */
export function parseSeoSlug(raw) {
  if (!raw || typeof raw !== 'string' || raw.trim().length < 3) {
    throw badRequest('Введите URL-адрес для SEO-ссылки (минимум 3 символа, латиница)');
  }
  const trimmed = raw.trim();
  const cleanSlug = trimmed.toLowerCase().replace(/[^a-z0-9-]/g, '').replace(/-+/g, '-');
  if (cleanSlug !== trimmed || cleanSlug.length < 3) {
    throw badRequest('URL может содержать только латинские буквы, цифры и дефис');
  }
  return cleanSlug;
}

/** Текущий активный SEO slug компании (для продления пакета без ввода нового). */
async function findCompanySeoSlugTx(client, companyId) {
  const row = (await client.query(
    `SELECT cso.seo_slug FROM company_service_orders cso
       JOIN paid_services ps ON ps.id = cso.service_id
      WHERE cso.company_id = $1 AND ps.code = 'co_seo'
        AND cso.seo_slug IS NOT NULL AND cso.seo_slug <> ''
        AND cso.status = 'active' AND cso.expires_at > now()
      ORDER BY cso.expires_at DESC LIMIT 1`,
    [companyId]
  )).rows[0];
  return row?.seo_slug ?? null;
}

/**
 * SEO slug для покупки/продления: при продлении без нового значения
 * переиспользуем текущий активный slug компании.
 */
export async function resolveSeoSlugTx(client, { companyId, svc, seoSlug }) {
  const needsSeo = Boolean(svc.requires_slug) || PACKAGE_WITH_SEO.has(svc.code);
  if (!needsSeo) return null;
  const raw = typeof seoSlug === 'string' ? seoSlug.trim() : '';
  if (!raw) {
    const existing = await findCompanySeoSlugTx(client, companyId);
    if (existing) return existing;
    throw badRequest('Введите URL-адрес для SEO-ссылки (минимум 3 символа, латиница)');
  }
  return parseSeoSlug(raw);
}

/**
 * Уникальность SEO slug среди активных услуг ДРУГИХ компаний: своя компания
 * исключена, иначе продление с тем же адресом конфликтовало бы само с собой.
 */
export async function assertSeoSlugAvailableTx(client, cleanSlug, companyId) {
  if (!cleanSlug) return;
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [cleanSlug]);
  const existing = (await client.query(
    `SELECT cso.id FROM company_service_orders cso
       JOIN paid_services ps ON ps.id = cso.service_id
      WHERE cso.seo_slug = $1 AND cso.status = 'active'
        AND cso.expires_at > now() AND ps.code = 'co_seo'
        AND cso.company_id <> $2
      FOR UPDATE OF cso`,
    [cleanSlug, companyId]
  )).rows;
  if (existing.length > 0) {
    throw new HttpError(409, 'Этот URL уже занят. Выберите другой.');
  }
}

/**
 * Общая часть покупки/продления пакета компанией внутри уже открытой
 * транзакции: SEO slug, расчёт срока с продлением, вставка заказа,
 * закрытие прежнего активного заказа той же услуги и активация состава.
 */
export async function createCompanyPackageOrderTx(client, {
  svc, companyId, userId, seoSlug = null, payable = null,
}) {
  const cleanSlug = await resolveSeoSlugTx(client, { companyId, svc, seoSlug });
  if (cleanSlug) await assertSeoSlugAvailableTx(client, cleanSlug, companyId);

  const { durationDays } = validateServicePriceAndDuration(svc);
  const startsAt = new Date();

  // Продление: если тот же пакет ещё активен, новый срок считается от
  // текущего окончания (GREATEST(expires_at, now()) + durationDays).
  const activeSame = (await client.query(
    `SELECT id, expires_at FROM company_service_orders
      WHERE company_id = $1 AND service_id = $2
        AND status = 'active' AND expires_at > now()
      ORDER BY expires_at DESC LIMIT 1 FOR UPDATE`,
    [companyId, svc.id]
  )).rows[0];
  const baseMs = activeSame?.expires_at
    ? Math.max(new Date(activeSame.expires_at).getTime(), startsAt.getTime())
    : startsAt.getTime();
  const expiresAt = new Date(baseMs + durationDays * 24 * 60 * 60 * 1000);

  const verificationFastTrack = VERIFIED_SERVICE_CODES.includes(svc.code);

  const order = (await client.query(
    `INSERT INTO company_service_orders
       (company_id, service_id, profile_id, status, price, starts_at, expires_at,
        seo_slug, verification_fast_track)
     VALUES ($1, $2, $3, 'active', $4, $5, $6, $7, $8) RETURNING *`,
    [companyId, svc.id, userId, payable ?? Number(svc.price), startsAt, expiresAt, cleanSlug, verificationFastTrack]
  )).rows[0];

  // Прежний активный заказ той же услуги закрываем после вставки нового.
  await client.query(
    `UPDATE company_service_orders
        SET status = 'expired', updated_at = now()
      WHERE company_id = $1 AND service_id = $2
        AND status = 'active' AND id <> $3`,
    [companyId, svc.id, order.id]
  );

  if (PACKAGE_COMPANY_SERVICES[svc.code] || PACKAGE_USER_BOOSTS[svc.code]) {
    await activatePackageContents(client, {
      packageCode: svc.code,
      companyId,
      userId,
      parentOrderId: order.id,
      expiresAt,
      cleanSlug,
    });
  }

  const fastTrackIncluded = verificationFastTrack
    || (PACKAGE_COMPANY_SERVICES[svc.code] || []).includes('co_verified');

  return { order, expiresAt, cleanSlug, verificationFastTrack, fastTrackIncluded };
}

/** Применить эффект буста к объявлению. */
async function applyBoostEffect(client, code, listingId, expiresAt) {
  // GREATEST: новая услуга продлевает срок, но никогда не обрезает уже
  // оплаченный (например, когда пакет даёт короткий буст поверх длинного VIP).
  if (code === 'vip') {
    await client.query(
      `UPDATE listings
          SET is_featured = true,
              featured_until = GREATEST(COALESCE(featured_until, now()), $1)
        WHERE id = $2`,
      [expiresAt, listingId]
    );
  } else if (code === 'highlight') {
    await client.query(
      `UPDATE listings
          SET is_highlighted = true,
              highlighted_until = GREATEST(COALESCE(highlighted_until, now()), $1)
        WHERE id = $2`,
      [expiresAt, listingId]
    );
  } else if (code === 'bump') {
    await client.query(
      `UPDATE listings
          SET status = 'boosted',
              promoted_until = GREATEST(COALESCE(promoted_until, now()), $1)
        WHERE id = $2`,
      [expiresAt, listingId]
    );
  }
}

/**
 * Списать доступные кредиты бустов на новое объявление (в транзакции создания).
 * Возвращает количество применённых кредитов.
 */
export async function applyBoostCreditsToListings(client, userId, listingId) {
  let applied = 0;
  // Только к опубликованному объявлению: создаваемое объявление всегда
  // pending, и кредит «bump» не должен делать его публичным без модерации.
  const target = (await client.query('SELECT status FROM listings WHERE id = $1', [listingId])).rows[0];
  if (!target || !['active', 'boosted'].includes(target.status)) return 0;
  for (const code of ['bump', 'highlight', 'vip']) {
    const svc = (await client.query(
      'SELECT id FROM paid_services WHERE code = $1 AND is_active = true', [code]
    )).rows[0];
    if (!svc) continue;

    const credit = (await client.query(
      `SELECT id, expires_at FROM user_service_orders
        WHERE user_id = $1 AND service_id = $2 AND listing_id IS NULL
          AND status = 'active' AND expires_at > now()
        ORDER BY expires_at ASC LIMIT 1
        FOR UPDATE SKIP LOCKED`,
      [userId, svc.id]
    )).rows[0];
    if (!credit) continue;

    await client.query('UPDATE user_service_orders SET listing_id = $1 WHERE id = $2', [listingId, credit.id]);
    await applyBoostEffect(client, code, listingId, credit.expires_at);
    applied += 1;
  }
  return applied;
}

/** Цена и срок услуги должны быть конечными неотрицательными числами. */
function validateServicePriceAndDuration(svc) {
  const price = Number(svc.price);
  const durationDays = Number(svc.duration_days);
  if (!Number.isFinite(price) || price < 0) {
    throw badRequest('Некорректная стоимость услуги');
  }
  if (!Number.isFinite(durationDays) || durationDays < 0) {
    throw badRequest('Некорректный срок услуги');
  }
  return { price, durationDays };
}

/**
 * Проверка активной услуги для listing.
 * Возвращает true если у пользователя есть активная услуга данного типа на данное объявление.
 */
export async function hasActiveService(userId, serviceCode, listingId) {
  const { rows } = await pool.query(
    `SELECT uso.id FROM user_service_orders uso
     JOIN paid_services ps ON ps.id = uso.service_id
     WHERE uso.user_id = $1 AND ps.code = $2
       AND uso.listing_id = $3
       AND uso.status = 'active' AND uso.expires_at > now()`,
    [userId, serviceCode, listingId]
  );
  return rows.length > 0;
}

/**
 * Проверка активного пакета/услуги для компании (без привязки к listing).
 */
export async function hasActiveCompanyService(companyId, serviceCode) {
  const { rows } = await pool.query(
    `SELECT cso.id FROM company_service_orders cso
     JOIN paid_services ps ON ps.id = cso.service_id
     WHERE cso.company_id = $1 AND ps.code = $2
       AND cso.status = 'active' AND cso.expires_at > now()`,
    [companyId, serviceCode]
  );
  return rows.length > 0;
}

/**
 * Получить пакет компании (если есть активный).
 */
export async function getCompanyPackage(companyId) {
  const { rows } = await pool.query(
    `SELECT cso.*, ps.code, ps.name FROM company_service_orders cso
     JOIN paid_services ps ON ps.id = cso.service_id
     WHERE cso.company_id = $1
       AND ps.target = 'package'
       AND cso.status = 'active' AND cso.expires_at > now()
     ORDER BY cso.expires_at DESC LIMIT 1`,
    [companyId]
  );
  return rows[0] || null;
}

/**
 * Доступ к приватным данным компании (аналитика, активные услуги) — только
 * владельцу, модератору компании или админу. Без этой проверки любой
 * авторизованный пользователь читал аналитику и подписки чужой компании (IDOR).
 */
async function canViewCompany(companyId, user) {
  if (user.role === 'admin') return true;
  const { rows } = await pool.query(
    `SELECT 1 FROM companies c
     WHERE c.id = $1
       AND (c.user_id = $2 OR EXISTS (
         SELECT 1 FROM company_members m WHERE m.company_id = c.id AND m.user_id = $2
       ))`,
    [companyId, user.id]
  );
  return rows.length > 0;
}

// -------------------------------------------------------
// GET /api/services — публичный каталог активных услуг.
// Поштучные услуги компаний (target = 'company') из продажи убраны:
// отдаём только individual и package. ?target=company вернёт пустой список.
// -------------------------------------------------------
router.get('/', asyncHandler(async (req, res) => {
  const target = req.query.target;
  let q = "SELECT * FROM paid_services WHERE is_active = true AND target IN ('individual', 'package')";
  const params = [];
  if (target) {
    params.push(target);
    q += ` AND target = $${params.length}`;
  }
  q += ' ORDER BY sort_order ASC';
  const { rows } = await pool.query(q, params);
  res.json({ services: rows });
}));

// -------------------------------------------------------
// GET /api/services/packages/matrix — матрица сравнения пакетов
// Публично. Строки матрицы строятся из реального состава пакетов
// (PACKAGE_COMPANY_SERVICES / PACKAGE_USER_BOOSTS), а не из маркетингового
// текста: что пакет реально даёт, то и в таблице.
// -------------------------------------------------------
router.get('/packages/matrix', asyncHandler(async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT code, name, price, currency, listing_limit
       FROM paid_services
      WHERE is_active = true AND code IN ('pkg_basic', 'pkg_advanced', 'pkg_premium')
      ORDER BY sort_order`
  );
  const packages = rows.map((row) => {
    const included = PACKAGE_COMPANY_SERVICES[row.code] ?? [];
    const boosts = PACKAGE_USER_BOOSTS[row.code] ?? {};
    return {
      code: row.code,
      name: row.name,
      price: Number(row.price),
      currency: row.currency,
      features: {
        listing_limit: row.listing_limit == null ? 'Без ограничений' : `До ${row.listing_limit}`,
        bump: boosts.bump ?? 0,
        highlight: boosts.highlight ?? 0,
        verification: included.includes('co_verified'),
        vip_magazine: included.includes('co_vip_magazine'),
        unlimited: included.includes('co_unlimited'),
        seo: included.includes('co_seo'),
        ai_bot: included.includes('co_ai_bot'),
        shop_promo: included.includes('co_shop_promo'),
        premium_showcase: included.includes('co_premium_vitrina'),
        analytics: included.includes('co_analytics'),
        priority: row.code === 'pkg_premium',
      },
    };
  });
  res.json({
    packages,
    features: [
      { key: 'listing_limit', label: 'Объявлений включено', type: 'text' },
      { key: 'bump', label: 'Поднятие в топ', type: 'count' },
      { key: 'highlight', label: 'Выделение цветом', type: 'count' },
      { key: 'verification', label: 'Ускоренная проверка компании', type: 'bool' },
      { key: 'vip_magazine', label: 'VIP-магазин', type: 'bool' },
      { key: 'unlimited', label: 'Безлимит объявлений', type: 'bool' },
      { key: 'seo', label: 'SEO-ссылка', type: 'bool' },
      { key: 'ai_bot', label: 'AI-помощник в чате', type: 'bool' },
      { key: 'shop_promo', label: 'Реклама магазина на главной', type: 'bool' },
      { key: 'premium_showcase', label: 'Премиум-витрина', type: 'bool' },
      { key: 'analytics', label: 'Расширенная аналитика', type: 'bool' },
      { key: 'priority', label: 'Приоритет в каталоге', type: 'bool' },
    ],
  });
}));

// -------------------------------------------------------
// GET /api/services/my — активные услуги текущего пользователя
// -------------------------------------------------------
router.get('/my', auth, asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT uso.*, ps.code, ps.name, ps.type, ps.target, l.title as listing_title
     FROM user_service_orders uso
     JOIN paid_services ps ON ps.id = uso.service_id
     LEFT JOIN listings l ON l.id = uso.listing_id
     WHERE uso.user_id = $1 AND uso.status = 'active' AND uso.expires_at > now()
     ORDER BY uso.expires_at DESC`,
    [req.user.id]
  );
  res.json({ orders: rows });
}));

// -------------------------------------------------------
// POST /api/services/buy — купить услугу
// body: { service_id, listing_id? }
// -------------------------------------------------------
router.post('/buy', auth, asyncHandler(async (req, res) => {
  const { service_id, listing_id } = req.body;
  if (!service_id) return res.status(400).json({ error: 'service_id обязателен' });

  const svc = (await pool.query('SELECT * FROM paid_services WHERE id = $1 AND is_active = true', [service_id])).rows[0];
  if (!svc) return res.status(404).json({ error: 'Услуга не найдена' });
  // Сторис создаются только через /api/stories — здесь не было эффекта, но
  // деньги списывались. Явно закрываем этот путь.
  if (svc.code === 'story') {
    return res.status(410).json({ error: 'Сторис создаётся через /api/stories' });
  }
  // Здесь оформляются только услуги физлиц: пакеты компаний покупаются
  // через /api/services/buy-company или /api/paid-services/:id/order.
  if (svc.target !== 'individual') {
    return res.status(400).json({ error: 'Эта услуга оформляется в разделе «Для компаний»' });
  }

  // Для individual услуг на listing — проверяем ownership
  if (svc.target === 'individual' && listing_id) {
    const lrow = (await pool.query('SELECT user_id, company_id FROM listings WHERE id = $1', [listing_id])).rows[0];
    if (!lrow || lrow.user_id !== req.user.id) {
      return res.status(403).json({ error: 'Это не ваше объявление' });
    }
    if (lrow.company_id) {
      return res.status(400).json({ error: 'Индивидуальная услуга не может быть применена к объявлению компании' });
    }
  }

  // Буст не должен публиковать немодерированное объявление: «bump» менял
  // статус на boosted, и pending/blocked попадало в каталог в обход проверки.
  if (svc.type === 'boost' && listing_id) {
    const st = (await pool.query('SELECT status FROM listings WHERE id = $1', [listing_id])).rows[0];
    if (!st || !['active', 'boosted'].includes(st.status)) {
      return res.status(400).json({ error: 'Услугу можно применить только к опубликованному объявлению' });
    }
  }

  // Отрицательная цена увеличивала бы баланс при списании — проверяем до BEGIN.
  const { price, durationDays } = validateServicePriceAndDuration(svc);
  const promoCode = (req.body || {}).promo_code;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Промокод списывается ВНУТРИ транзакции покупки: если покупка откатится,
    // redemption тоже откатится. payable — реальная сумма к списанию.
    let payable = price;
    if (promoCode) {
      const promo = await consumePromoDiscountTx(
        { code: promoCode, userId: req.user.id, serviceCode: svc.code, baseAmount: price },
        client
      );
      payable = promo.payable;
    }

    // Проверяем баланс
    const profile = (await client.query('SELECT balance FROM profiles WHERE id = $1', [req.user.id])).rows[0];
    if (!profile) throw badRequest('Пользователь не найден');
    if (Number(profile.balance) < payable) {
      throw insufficientFunds(payable, Number(profile.balance));
    }

    await deductBalance(req.user.id, payable, `service:${svc.code}`, `Услуга: ${svc.name}`, client);

    // Создаём запись о заказе.
    const startsAt = new Date();
    let expiresAt = new Date(startsAt.getTime() + durationDays * 24 * 60 * 60 * 1000);

    // Повторная покупка продлевает услугу. Раньше срок перезаписывался
    // «сейчас + длительность», и докупка могла укоротить уже оплаченный период.
    const untilColumn = svc.type === 'boost' && listing_id ? BOOST_UNTIL_COLUMN[svc.code] : null;
    if (untilColumn) {
      const current = (await client.query(
        `SELECT ${untilColumn} AS until FROM listings WHERE id = $1 FOR UPDATE`,
        [listing_id]
      )).rows[0];
      const currentUntil = current?.until ? new Date(current.until) : null;
      if (currentUntil && currentUntil > startsAt) {
        expiresAt = new Date(currentUntil.getTime() + durationDays * 24 * 60 * 60 * 1000);
      }
    }

    const { rows } = await client.query(
      `INSERT INTO user_service_orders (user_id, service_id, listing_id, status, price, starts_at, expires_at)
       VALUES ($1, $2, $3, 'active', $4, $5, $6) RETURNING *`,
      [req.user.id, svc.id, listing_id || null, payable, startsAt, expiresAt]
    );

    // Если boost-услуга — обновляем listing
    if (svc.type === 'boost' && listing_id) {
      if (svc.code === 'vip') {
        await client.query(
          `UPDATE listings SET is_featured = true, featured_until = $1 WHERE id = $2`,
          [expiresAt, listing_id]
        );
      } else if (svc.code === 'bump') {
        await client.query(
          `UPDATE listings SET status = 'boosted', promoted_until = $1 WHERE id = $2`,
          [expiresAt, listing_id]
        );
      } else if (svc.code === 'highlight') {
        await client.query(
          `UPDATE listings SET is_highlighted = true, highlighted_until = $1 WHERE id = $2`,
          [expiresAt, listing_id]
        );
      } else if (svc.code === 'urgent') {
        await client.query(
          `UPDATE listings SET is_urgent = true, urgent_until = $1 WHERE id = $2`,
          [expiresAt, listing_id]
        );
      }
    }

    await client.query('COMMIT');

    // Уведомление
    await createNotification({
      userId: req.user.id,
      type: 'payment',
      title: 'Услуга активирована',
      message: `Услуга «${svc.name}» активирована до ${expiresAt.toLocaleDateString('ru-RU')}`,
      link: '/dashboard',
    });

    // Клиент сразу обновляет карточку по этим флагам, не дожидаясь
    // перезагрузки ленты.
    const listingState = listing_id
      ? (await pool.query(
          'SELECT id, status, is_featured, is_highlighted, is_urgent FROM listings WHERE id = $1',
          [listing_id]
        )).rows[0] ?? null
      : null;
    const profileUpdated = (await pool.query('SELECT balance FROM profiles WHERE id = $1', [req.user.id])).rows[0];
    res.json({ order: rows[0], balance: profileUpdated.balance, listing: listingState });
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}));

// -------------------------------------------------------
// POST /api/services/buy-story — deprecated (оплата теперь встроена в создание сторис)
// -------------------------------------------------------
router.post('/buy-story', auth, asyncHandler(async (req, res) => {
  res.status(410).json({ error: 'Оплата сторис теперь встроена в публикацию. Создавайте сторис — первые 3/мес бесплатно.' });
}));

// -------------------------------------------------------
// GET /api/services/story-info — информация о сторис-политике
// -------------------------------------------------------
router.get('/story-info', auth, asyncHandler(async (req, res) => {
  const currentMonth = new Date().toISOString().slice(0, 7);
  const profile = (await pool.query(
    'SELECT free_stories_used, free_stories_month FROM profiles WHERE id = $1', [req.user.id]
  )).rows[0];
  const used = (profile?.free_stories_month === currentMonth) ? (profile?.free_stories_used ?? 0) : 0;
  const FREE_LIMIT = 3;
  res.json({
    free_limit: FREE_LIMIT,
    free_used: used,
    free_remaining: Math.max(0, FREE_LIMIT - used),
    // Должно совпадать с server/balance.js (STORY_PRICE): списание идёт
    // едино для личных и корпоративных шопсов.
    price_after_free: 100,
  });
}));

// -------------------------------------------------------
// DELETE /api/services/:id — отменить услугу (возврат не производится)
// -------------------------------------------------------
router.delete('/:id', auth, asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `UPDATE user_service_orders SET status = 'cancelled'
     WHERE id = $1 AND user_id = $2 AND status = 'active'
     RETURNING *`,
    [req.params.id, req.user.id]
  );
  if (rows.length === 0) return res.status(404).json({ error: 'Услуга не найдена или уже не активна' });
  res.json({ ok: true, order: rows[0] });
}));

// -------------------------------------------------------
// GET /api/services/company/:companyId — активные услуги компании + пакет
// -------------------------------------------------------
router.get('/company/:companyId', auth, asyncHandler(async (req, res) => {
  const companyId = req.params.companyId;

  if (!(await canViewCompany(companyId, req.user))) {
    return res.status(403).json({ error: 'Нет доступа к этой компании' });
  }

  // Пакет
  const pkg = await getCompanyPackage(companyId);

  // Активные услуги: дочерние услуги пакетов (price = 0, target = company)
  // и привязанные к пакету заказы не показываем — для клиента это одна
  // строка пакета. Легаси-заказы с оплатой остаются видимыми до срока.
  const { rows: orders } = await pool.query(
    `SELECT cso.*, ps.code, ps.name, ps.type
     FROM company_service_orders cso
     JOIN paid_services ps ON ps.id = cso.service_id
     WHERE cso.company_id = $1 AND cso.status = 'active' AND cso.expires_at > now()
       AND cso.parent_order_id IS NULL
       AND NOT (cso.price = 0 AND ps.target = 'company')
     ORDER BY cso.expires_at DESC`,
    [companyId]
  );

  res.json({ package: pkg, orders });
}));

// -------------------------------------------------------
// POST /api/services/buy-company — купить услугу для компании
// body: { service_id, company_id, listing_id? }
// -------------------------------------------------------
router.post('/buy-company', auth, asyncHandler(async (req, res) => {
  const { service_id, company_id, seo_slug } = req.body;
  if (!service_id || !company_id) return res.status(400).json({ error: 'service_id и company_id обязательны' });

  const svc = (await pool.query('SELECT * FROM paid_services WHERE id = $1 AND is_active = true', [service_id])).rows[0];
  if (!svc) return res.status(404).json({ error: 'Услуга не найдена' });
  // Адрес магазина покупается только через /services/domain/buy, где есть
  // проверка имени, модерация и создание заявки. Через общую покупку деньги
  // списывались бы без какого-либо эффекта.
  if (['co_domain_rent', 'co_domain_buy'].includes(svc.code)) {
    if (!(await isShopDomainsEnabled())) {
      return res.status(403).json({ error: 'Услуга адресов магазинов временно недоступна' });
    }
    return res.status(400).json({ error: 'Адрес магазина оформляется в разделе «Поддомен магазина»' });
  }
  if (svc.target === 'individual') return res.status(400).json({ error: 'Эта услуга не для компаний' });
  // Поштучные услуги компаний убраны из продажи: компаниям доступны только
  // пакеты, состав которых активируется дочерними заказами.
  if (svc.target !== 'package' || !COMPANY_PACKAGE_CODES.has(svc.code)) {
    return res.status(400).json({ error: 'Поштучные услуги для компаний отключены. Выберите пакет в разделе «Для компаний».' });
  }

  // Проверяем ownership компании (owner или модератор)
  const co = (await pool.query('SELECT user_id FROM companies WHERE id = $1', [company_id])).rows[0];
  if (!co) return res.status(404).json({ error: 'Компания не найдена' });
  const isOwner = co.user_id === req.user.id;
  if (!isOwner) {
    const mem = (await pool.query(
      `SELECT role, can_manage_listings FROM company_members WHERE company_id = $1 AND user_id = $2`,
      [company_id, req.user.id]
    )).rows[0];
    if (!mem || (mem.role !== 'owner' && !mem.can_manage_listings)) {
      return res.status(403).json({ error: 'Нет доступа к этой компании' });
    }
  }

  // Отрицательная цена увеличивала бы баланс при списании — проверяем до BEGIN.
  const { price } = validateServicePriceAndDuration(svc);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    let payable = price;
    const promoCode = (req.body || {}).promo_code;
    if (promoCode) {
      const promo = await consumePromoDiscountTx(
        { code: promoCode, userId: req.user.id, serviceCode: svc.code, baseAmount: price },
        client
      );
      payable = promo.payable;
    }

    const profile = (await client.query('SELECT balance FROM profiles WHERE id = $1', [req.user.id])).rows[0];
    if (!profile) throw badRequest('Пользователь не найден');
    if (Number(profile.balance) < payable) {
      throw insufficientFunds(payable, Number(profile.balance));
    }

    await deductBalance(req.user.id, payable, `company_service:${svc.code}`, `Услуга компании: ${svc.name}`, client);

    const { order, expiresAt, fastTrackIncluded } = await createCompanyPackageOrderTx(client, {
      svc,
      companyId: company_id,
      userId: req.user.id,
      seoSlug: seo_slug,
      payable,
    });

    await client.query('COMMIT');

    // Бейдж is_verified НЕ выставляется покупкой: верификацию решает только
    // администратор. Пакет лишь даёт ускоренную проверку реквизитов.
    await createNotification({
      userId: req.user.id,
      type: 'payment',
      title: 'Пакет компании активирован',
      message: `Пакет «${svc.name}» активирован до ${expiresAt.toLocaleDateString('ru-RU')}`
        + (fastTrackIncluded
          ? '. Ускоренная проверка реквизитов: бейдж выставит администратор после проверки'
          : ''),
      link: '/dashboard/company',
    });

    const profileUpdated = (await pool.query('SELECT balance FROM profiles WHERE id = $1', [req.user.id])).rows[0];
    res.json({ order, balance: profileUpdated.balance, listing: null });
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}));

// Ровно одна карточка витрины зарезервирована под магазин, купивший
// платную услугу «Реклама магазина на главной» (co_shop_promo).
// Если никто из владельцев её не купил — все карточки обычные.
const SHOP_PROMOTED_SLOTS = 1;

// -------------------------------------------------------
// GET /api/services/shop-companies — блок «Шопы» на главной.
//
// Две очереди (порядок строк задаёт позиции в карусели):
//   1) магазин с активной услугой co_shop_promo — первая карточка;
//      поддерживается и legacy-таблица company_shop_promotions.
//   2) обычные (company_shop_rotation) — вторая и дальше, своя ротация.
//
// Пустых мест не бывает: при отсутствии купившего все места занимают обычные.
// -------------------------------------------------------
router.get('/shop-companies', asyncHandler(async (req, res) => {
  const limit = Math.min(24, Math.max(1, parseInt(req.query.limit, 10) || 12));
  const client = await pool.connect();
  let featuredIds = [];
  let ordinaryIds = [];
  try {
    await client.query('BEGIN');

    // 1. Рекламируемый магазин: активная запись company_shop_promotions
    // (создаётся при покупке услуги co_shop_promo). Ротация по last_shown_at —
    // каждый заход показывает следующего из купивших, старый уходит в конец.
    const picked = await client.query(
      `SELECT p.company_id
         FROM company_shop_promotions p
         JOIN companies c ON c.id = p.company_id
        WHERE p.status = 'active'
          AND p.expires_at > now()
          AND c.is_active = true
          AND c.status = 'active'
        ORDER BY p.last_shown_at ASC NULLS FIRST, p.created_at ASC, p.company_id
        LIMIT $1
        FOR UPDATE OF p SKIP LOCKED`,
      [Math.min(SHOP_PROMOTED_SLOTS, limit)]
    );
    featuredIds = picked.rows.map((r) => r.company_id);
    if (featuredIds.length) {
      await client.query(
        `UPDATE company_shop_promotions
            SET last_shown_at = now(), show_count = show_count + 1, updated_at = now()
          WHERE company_id = ANY($1::uuid[])`,
        [featuredIds]
      );
    }

    // 2. Обычные: все остальные активные компании, своя независимая ротация.
    const remaining = limit - featuredIds.length;
    if (remaining > 0) {
      const ordinary = await client.query(
        `SELECT c.id
           FROM companies c
           LEFT JOIN company_shop_rotation r ON r.company_id = c.id
          WHERE c.is_active = true
            AND c.status = 'active'
            AND NOT (c.id = ANY($1::uuid[]))
            AND NOT EXISTS (
              SELECT 1 FROM company_shop_promotions p
              WHERE p.company_id = c.id AND p.status = 'active' AND p.expires_at > now()
            )
          ORDER BY r.last_shown_at ASC NULLS FIRST, c.created_at ASC, c.id ASC
          LIMIT $2
          FOR UPDATE OF c SKIP LOCKED`,
        [featuredIds, remaining]
      );
      ordinaryIds = ordinary.rows.map((r) => r.id);
      if (ordinaryIds.length) {
        await client.query(
          `INSERT INTO company_shop_rotation (company_id, last_shown_at, show_count, updated_at)
           SELECT id, now(), 1, now() FROM unnest($1::uuid[]) AS id
           ON CONFLICT (company_id) DO UPDATE SET
             last_shown_at = EXCLUDED.last_shown_at,
             show_count = company_shop_rotation.show_count + 1,
             updated_at = EXCLUDED.updated_at`,
          [ordinaryIds]
        );
      }
    }

    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }

  // Первая карточка — купивший рекламу (если есть), дальше обычные.
  const ids = [...featuredIds, ...ordinaryIds];
  if (!ids.length) return res.json({ companies: [], promoted_count: 0 });

  // Финальная выборка одним запросом: дублей быть не может, а порядок
  // строго соответствует позициям карусели (сначала реклама, потом ordinary).
  const { rows } = await pool.query(
    `SELECT c.*,
            owner.name AS owner_name,
            (c.id = ANY($2::uuid[])) AS is_promoted,
            (SELECT lower(d.subdomain) FROM company_domains d
              WHERE d.company_id = c.id AND d.status = 'active'
              ORDER BY d.created_at DESC LIMIT 1) AS subdomain,
            EXISTS (
              SELECT 1 FROM company_service_orders vipo
              JOIN paid_services vips ON vips.id = vipo.service_id
              WHERE vipo.company_id = c.id AND vips.code = 'co_vip_magazine'
                AND vipo.status = 'active' AND vipo.expires_at > now()
            ) AS is_vip_magazine,
            (SELECT count(*)::int FROM listings l WHERE l.company_id = c.id AND l.status = 'active') AS listing_count,
            (SELECT count(*)::int FROM company_subscribers cs WHERE cs.company_id = c.id) AS subscriber_count
       FROM companies c
       LEFT JOIN profiles owner ON owner.id = c.user_id
      WHERE c.id = ANY($1::uuid[])
      ORDER BY array_position($1::uuid[], c.id)`,
    [ids, featuredIds]
  );

  res.json({
    companies: rows.map(serializeServiceCompanyVerification),
    promoted_count: featuredIds.length,
  });
}));

// -------------------------------------------------------
// GET /api/services/shop-promotions/my — реклама компаний кабинета
// -------------------------------------------------------
router.get('/shop-promotions/my', auth, asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT sp.*,
            c.name AS company_name,
            c.slug AS company_slug,
            c.logo AS company_logo,
            ps.name AS service_name,
            ps.price AS service_price
       FROM company_shop_promotions sp
       JOIN companies c ON c.id = sp.company_id
       LEFT JOIN company_service_orders o ON o.id = sp.order_id
       LEFT JOIN paid_services ps ON ps.id = o.service_id
      WHERE sp.user_id = $1 OR c.user_id = $1
      ORDER BY (sp.status = 'active' AND sp.expires_at > now()) DESC, sp.expires_at DESC`,
    [req.user.id]
  );
  res.json({ promotions: rows });
}));

// -------------------------------------------------------
// GET /api/services/limits?category_id=&target= — проверить лимит
// -------------------------------------------------------
router.get('/limits', auth, asyncHandler(async (req, res) => {
  const { category_id, target } = req.query;
  if (!category_id || !target) return res.status(400).json({ error: 'category_id и target обязательны' });

  // Физические лица публикуют бесплатно и без ограничений.
  if (target === 'individual') return res.json({ has_limit: false, free_count: null, remaining: null });

  const limRow = (await pool.query(
    'SELECT free_count, price_per_extra FROM listing_limits WHERE category_id = $1 AND target = $2 AND is_active = true',
    [category_id, target]
  )).rows[0];

  if (!limRow) return res.json({ has_limit: false });

  // Count active listings
  const countQ = target === 'company'
    ? `SELECT count(*)::int as cnt FROM listings WHERE company_id = (SELECT company_id FROM company_members WHERE user_id = $1 LIMIT 1) AND category_id = $2 AND status != 'draft'`
    : `SELECT count(*)::int as cnt FROM listings WHERE user_id = $1 AND category_id = $2 AND status != 'draft' AND company_id IS NULL`;
  const cnt = (await pool.query(countQ, [req.user.id, category_id])).rows[0].cnt;

  res.json({
    has_limit: true,
    free_count: limRow.free_count,
    price_per_extra: Number(limRow.price_per_extra),
    used_count: cnt,
    remaining: Math.max(0, limRow.free_count - cnt),
  });
}));

// -------------------------------------------------------
// Поддомены магазинов: проверка, заявка на модерацию, мой адрес,
// статус заявки и освобождение.
//
// Оплата НЕ подключает домен сразу: создаётся pending-заявка, которую
// рассматривает администратор. Активный company_domains появляется только
// после /api/admin/domains/:id/approve.
// -------------------------------------------------------

/** Публичный вид заявки — без внутренних полей сервиса. */
export function serializeDomainRequest(row) {
  if (!row) return null;
  return {
    id: row.id,
    company_id: row.company_id,
    user_id: row.user_id,
    subdomain: row.subdomain,
    mode: row.mode,
    order_id: row.order_id,
    status: row.status,
    reject_reason: row.reject_reason ?? null,
    expires_at: row.expires_at ?? null,
    submitted_at: row.submitted_at,
    reviewed_at: row.reviewed_at ?? null,
    reviewed_by: row.reviewed_by ?? null,
  };
}

router.get('/domain/check', asyncHandler(async (req, res) => {
  const name = normalizeSubdomain(cleanDomainLabel(req.query.name));
  if (!name) return res.status(400).json({ error: 'Некорректное имя поддомена' });
  // Занятым считается и активный домен, и заявка на модерации/одобренная,
  // чтобы клиент не платил за адрес, который уже ждёт решения админа.
  const { rows } = await pool.query(
    `SELECT
       EXISTS (SELECT 1 FROM company_domains
                WHERE lower(subdomain) = $1 AND status = 'active')
       OR EXISTS (SELECT 1 FROM company_domain_requests
                   WHERE lower(subdomain) = $1
                     AND status IN ('pending', 'approved')
                     AND released_at IS NULL) AS taken`,
    [name]
  );
  res.json({ name, available: rows[0]?.taken !== true });
}));

router.get('/domain/my', auth, asyncHandler(async (req, res) => {
  const companyId = req.query.company_id;
  if (!companyId) return res.status(400).json({ error: 'company_id обязателен' });
  if (!(await canViewCompany(companyId, req.user))) {
    return res.status(403).json({ error: 'Нет доступа к этой компании' });
  }
  const { rows: domains } = await pool.query(
    `SELECT subdomain, mode, status, expires_at FROM company_domains
      WHERE company_id = $1 AND status = 'active'
      ORDER BY created_at DESC LIMIT 1`,
    [companyId]
  );
  const { rows } = await pool.query(
    `SELECT * FROM company_domain_requests
      WHERE company_id = $1
      ORDER BY submitted_at DESC, created_at DESC LIMIT 1`,
    [companyId]
  );
  const request = rows[0] ?? null;
  const domain = domains[0] ?? null;
  res.json({
    domain,
    request: serializeDomainRequest(request),
    status: domain ? 'active' : (request?.status ?? 'none'),
  });
}));

// Статус последней заявки с причиной отказа (для клиентского кабинета).
router.get('/domain/request', auth, asyncHandler(async (req, res) => {
  const companyId = req.query.company_id || req.query.companyId;
  if (!companyId) return res.status(400).json({ error: 'company_id обязателен' });
  if (!(await canViewCompany(companyId, req.user))) {
    return res.status(403).json({ error: 'Нет доступа к этой компании' });
  }
  const { rows } = await pool.query(
    `SELECT * FROM company_domain_requests
      WHERE company_id = $1
      ORDER BY submitted_at DESC, created_at DESC LIMIT 1`,
    [companyId]
  );
  const request = rows[0] ?? null;
  res.json({
    request: serializeDomainRequest(request),
    status: request?.status ?? null,
    reject_reason: request?.reject_reason ?? null,
  });
}));

router.post('/domain/buy', auth, asyncHandler(async (req, res) => {
  // Услуга поддоменов может быть глобально отключена в админке.
  if (!(await isShopDomainsEnabled())) {
    return res.status(403).json({ error: 'Услуга поддоменов временно недоступна' });
  }
  const name = normalizeSubdomain(cleanDomainLabel((req.body || {}).name));
  const mode = (req.body || {}).mode === 'buy' ? 'buy' : 'rent';
  const companyId = (req.body || {}).company_id;
  if (!name) return res.status(400).json({ error: 'Некорректное имя поддомена' });
  if (!companyId) return res.status(400).json({ error: 'company_id обязателен' });

  const code = mode === 'buy' ? 'co_domain_buy' : 'co_domain_rent';
  const svc = (await pool.query(
    'SELECT * FROM paid_services WHERE code = $1 AND is_active = true', [code]
  )).rows[0];
  if (!svc) return res.status(404).json({ error: 'Услуга поддомена не найдена' });

  const co = (await pool.query('SELECT user_id, name FROM companies WHERE id = $1', [companyId])).rows[0];
  if (!co) return res.status(404).json({ error: 'Компания не найдена' });
  const isOwner = co.user_id === req.user.id || req.user.role === 'admin';
  if (!isOwner) {
    const mem = (await pool.query(
      `SELECT 1 FROM company_members WHERE company_id = $1 AND user_id = $2 AND role = 'owner'`,
      [companyId, req.user.id]
    )).rows;
    if (!mem.length) return res.status(403).json({ error: 'Нет доступа к компании' });
  }

  const { price, durationDays } = validateServicePriceAndDuration(svc);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`domain:${name}`]);

    const taken = (await client.query(
      `SELECT EXISTS (SELECT 1 FROM company_domains
                        WHERE lower(subdomain) = $1 AND status = 'active')
         OR EXISTS (SELECT 1 FROM company_domain_requests
                     WHERE lower(subdomain) = $1
                       AND status IN ('pending', 'approved')
                       AND released_at IS NULL) AS taken`, [name]
    )).rows[0].taken;
    if (taken) throw new HttpError(409, 'Этот адрес уже занят или ожидает модерации');

    const companyBusy = (await client.query(
      `SELECT EXISTS (SELECT 1 FROM company_domain_requests
                       WHERE company_id = $1
                         AND status IN ('pending', 'approved')
                         AND released_at IS NULL) AS busy`, [companyId]
    )).rows[0].busy;
    if (companyBusy) throw new HttpError(409, 'У компании уже есть активная заявка на адрес');

    let payable = price;
    const promoCode = (req.body || {}).promo_code;
    if (promoCode) {
      const promo = await consumePromoDiscountTx(
        { code: promoCode, userId: req.user.id, serviceCode: code, baseAmount: price }, client
      );
      payable = promo.payable;
    }

    const profile = (await client.query('SELECT balance FROM profiles WHERE id = $1', [req.user.id])).rows[0];
    if (!profile || Number(profile.balance) < payable) {
      throw new HttpError(400, 'Недостаточно средств');
    }
    await deductBalance(req.user.id, payable, `domain:${code}:${name}`, `Адрес магазина: ${name}.okiok.ru`, client);

    const startsAt = new Date();
    const domainExpiresAt = mode === 'buy' ? null : new Date(startsAt.getTime() + durationDays * 86400000);
    // Заказ остаётся «бессрочным» для общей логики активных услуг: реальный
    // срок аренды контролирует company_domains.expires_at после одобрения.
    const orderExpiresAt = domainExpiresAt || new Date(Date.now() + 36500 * 86400000);
    const order = (await client.query(
      `INSERT INTO company_service_orders
         (company_id, service_id, profile_id, status, price, starts_at, expires_at)
       VALUES ($1, $2, $3, 'active', $4, $5, $6) RETURNING *`,
      [companyId, svc.id, req.user.id, payable, startsAt, orderExpiresAt]
    )).rows[0];

    const requestRow = (await client.query(
      `INSERT INTO company_domain_requests
         (company_id, user_id, subdomain, mode, order_id, status, expires_at)
       VALUES ($1, $2, $3, $4, $5, 'pending', $6) RETURNING *`,
      [companyId, req.user.id, name, mode, order.id, domainExpiresAt]
    )).rows[0];

    await client.query('COMMIT');

    sendAdminNotifications({
      type: 'domain',
      title: 'Новая заявка на адрес магазина',
      message: `${name}.okiok.ru — ${mode === 'buy' ? 'покупка' : 'аренда'}, компания ${co.name || companyId}`,
      link: '/admin/domains',
    }).catch(() => {});
    await createNotification({
      userId: req.user.id,
      type: 'domain',
      title: 'Заявка на адрес магазина принята',
      message: `${name}.okiok.ru будет подключён после проверки администратором`,
      link: '/dashboard/company',
    }).catch(() => {});

    res.json({
      request: serializeDomainRequest(requestRow),
      status: 'pending',
      order: { id: order.id },
      balance: profile.balance - Number(payable),
    });
  } catch (e) {
    if (e?.code === '23505') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Этот адрес уже занят или ожидает модерации' });
    }
    if (e instanceof HttpError) {
      await client.query('ROLLBACK');
      return res.status(e.status).json({ error: e.publicMessage });
    }
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}));

router.delete('/domain/release', auth, asyncHandler(async (req, res) => {
  const companyId = (req.body || {}).company_id || req.query.company_id;
  if (!companyId) return res.status(400).json({ error: 'company_id обязателен' });

  const co = (await pool.query('SELECT user_id FROM companies WHERE id = $1', [companyId])).rows[0];
  if (!co) return res.status(404).json({ error: 'Компания не найдена' });
  const isOwner = co.user_id === req.user.id || req.user.role === 'admin';
  if (!isOwner) {
    const mem = (await pool.query(
      `SELECT 1 FROM company_members WHERE company_id = $1 AND user_id = $2 AND role = 'owner'`,
      [companyId, req.user.id]
    )).rows;
    if (!mem.length) return res.status(403).json({ error: 'Нет доступа к компании' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rowCount } = await client.query(
      `UPDATE company_domains SET status = 'released', updated_at = now()
        WHERE company_id = $1 AND status = 'active'`,
      [companyId]
    );
    // Освобождённая заявка не должна блокировать поддомен при повторной подаче.
    await client.query(
      `UPDATE company_domain_requests
          SET released_at = now(), updated_at = now()
        WHERE company_id = $1 AND status = 'approved' AND released_at IS NULL`,
      [companyId]
    );
    await client.query('COMMIT');
    res.json({ released: rowCount > 0 });
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}));

// -------------------------------------------------------
// GET /api/services/my-credits — неиспользованные бусты из пакетов
// -------------------------------------------------------
router.get('/my-credits', auth, asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT s.code, count(*)::int AS count
       FROM user_service_orders o
       JOIN paid_services s ON s.id = o.service_id
      WHERE o.user_id = $1 AND o.listing_id IS NULL
        AND o.status = 'active' AND o.expires_at > now()
        AND s.code IN ('bump', 'highlight', 'vip')
      GROUP BY s.code`,
    [req.user.id]
  );
  const credits = { bump: 0, highlight: 0, vip: 0 };
  for (const r of rows) credits[r.code] = r.count;
  res.json({ credits });
}));

// -------------------------------------------------------
// GET /api/services/seo-slugs — список занятых SEO slug
// -------------------------------------------------------
router.get('/seo-slugs', asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT cso.seo_slug, c.name as company_name
     FROM company_service_orders cso
     JOIN companies c ON c.id = cso.company_id
     WHERE cso.seo_slug IS NOT NULL AND cso.status = 'active'
       AND cso.expires_at > now()`
  );
  res.json({ slugs: rows });
}));

// -------------------------------------------------------
// GET /api/services/analytics/:companyId — аналитика компании
// query: ?period=week|month|quarter
// -------------------------------------------------------
router.get('/analytics/:companyId', auth, asyncHandler(async (req, res) => {
  const companyId = req.params.companyId;
  const period = req.query.period || 'month';

  if (!(await canViewCompany(companyId, req.user))) {
    return res.status(403).json({ error: 'Нет доступа к этой компании' });
  }

  // Проверяем, есть ли активная аналитика
  const hasAnalytics = await hasActiveCompanyService(companyId, 'co_analytics');
  if (!hasAnalytics) {
    return res.status(403).json({ error: 'Аналитика не подключена. Расширенная аналитика входит в пакет «Премиум» — подключите его в разделе тарифов.' });
  }

  const days = period === 'week' ? 7 : period === 'quarter' ? 90 : 30;
  const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  // Агрегация просмотров из listings
  const viewsData = await pool.query(
    `SELECT date(l.created_at) as day, sum(l.views_count) as views
     FROM listings l
     WHERE l.company_id = $1 AND l.created_at >= $2
     GROUP BY day ORDER BY day`,
    [companyId, startDate]
  );

  // Агрегация из company_analytics_daily (если есть)
  const analyticsData = await pool.query(
    `SELECT date, views, contacts, favorites, messages
     FROM company_analytics_daily
     WHERE company_id = $1 AND date >= $2
     ORDER BY date`,
    [companyId, startDate.toISOString().slice(0, 10)]
  );

  // Количество объявлений
  const listingsCount = (await pool.query(
    'SELECT count(*)::int as cnt FROM listings WHERE company_id = $1 AND status IN ($2, $3)',
    [companyId, 'active', 'boosted']
  )).rows[0].cnt;

  // Города из объявлений
  const cities = (await pool.query(
    `SELECT city, count(*)::int as cnt FROM listings
     WHERE company_id = $1 AND city != '' AND status IN ('active','boosted')
     GROUP BY city ORDER BY cnt DESC LIMIT 10`,
    [companyId]
  )).rows;

  // Итого за период
  const totals = (await pool.query(
    `SELECT COALESCE(sum(views),0) as views, COALESCE(sum(contacts),0) as contacts,
            COALESCE(sum(favorites),0) as favorites, COALESCE(sum(messages),0) as messages
     FROM company_analytics_daily
     WHERE company_id = $1 AND date >= $2`,
    [companyId, startDate.toISOString().slice(0, 10)]
  )).rows[0];

  // Конверсия ( contacts / views * 100 )
  const conversion = totals.views > 0 ? ((totals.contacts / totals.views) * 100).toFixed(1) : '0.0';

  res.json({
    period,
    totals: {
      views: Number(totals.views) || 0,
      contacts: Number(totals.contacts) || 0,
      favorites: Number(totals.favorites) || 0,
      messages: Number(totals.messages) || 0,
      conversion: Number(conversion),
    },
    daily: analyticsData.rows.length > 0 ? analyticsData.rows : viewsData.rows,
    cities,
    listings_count: listingsCount,
  });
}));

// -------------------------------------------------------
// GET /api/services/premium-companies — премиум-компании для главной
// -------------------------------------------------------
router.get('/premium-companies', asyncHandler(async (req, res) => {
  // is_premium больше не выставляется навсегда: премиум живёт ровно до
  // expires_at активного заказа. Legacy-флаг админки учитываем только если
  // у компании не было заказов премиум-услуги (иначе это просроченная покупка).
  const { rows } = await pool.query(
    `SELECT c.id, c.name, c.slug, c.logo, c.description, c.rating, c.reviews_count,
            true AS is_premium,
            (c.verification_status = 'approved') AS is_verified
     FROM companies c
     WHERE c.is_active = true
       AND c.status = 'active'
       AND (EXISTS (
              SELECT 1 FROM company_service_orders o
              JOIN paid_services s ON s.id = o.service_id
              WHERE o.company_id = c.id AND s.code = ANY($1::text[])
                AND o.status = 'active' AND o.expires_at > now()
            )
            OR (c.is_premium = true AND NOT EXISTS (
              SELECT 1 FROM company_service_orders o
              JOIN paid_services s ON s.id = o.service_id
              WHERE o.company_id = c.id AND s.code = ANY($1::text[])
            )))
     ORDER BY c.rating DESC NULLS LAST, c.reviews_count DESC
     LIMIT 20`,
    [PREMIUM_SERVICE_CODES]
  );
  res.json({ companies: rows });
}));

export default router;
