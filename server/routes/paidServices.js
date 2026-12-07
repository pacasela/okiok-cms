/**
 * Routes: /api/paid-services и /api/admin/paid-services.
 *
 * Платные услуги для компаний (тарифы/плюшки). Каталог услуг хранится
 * в paid_services; заказы компаний — в company_service_orders; активные
 * бусты объявлений — в company_boosts.
 *
 *  Public:
 *   GET  /api/paid-services                     — публичный каталог активных услуг.
 *   POST /api/paid-services/:id/order           (auth, owner компании) — оформить услугу.
 *   GET  /api/companies/:id/paid-services       (owner) — активные услуги компании.
 *
 *  Admin (auth + adminOnly, монтируется как /api/admin/paid-services):
 *   GET    /api/admin/paid-services             — все услуги каталога.
 *   POST   /api/admin/paid-services             — создать услугу.
 *   PATCH  /api/admin/paid-services/:id         — изменить услугу.
 *   DELETE /api/admin/paid-services/:id         — удалить услугу.
 */

import express from 'express';
import pool from '../db.js';
import { auth, adminOnly, asyncHandler } from '../auth.js';
import { deductBalance } from '../balance.js';
import { badRequest } from '../errors.js';
import { createNotification } from '../notifications.js';
import { consumePromoDiscountTx } from '../promos.js';

const router = express.Router();

// Покупка этих услуг даёт только «ускоренную проверку» (отметка в заказе).
// Бейдж is_verified выставляет ТОЛЬКО администратор через заявку на
// верификацию — за деньги проверенную компанию получить нельзя.
const VERIFIED_SERVICE_CODES = ['co_verified', 'verified_seller'];

/** Проверка: пользователь — владелец (создатель) компании. */
async function isCompanyOwner(companyId, userId, isAdmin) {
  if (isAdmin) return true;
  const { rows } = await pool.query(
    `SELECT 1 FROM companies WHERE id = $1 AND user_id = $2`,
    [companyId, userId]
  );
  if (rows.length > 0) return true;
  // Владелец может быть задан и через company_members role='owner'.
  const { rows: members } = await pool.query(
    `SELECT 1 FROM company_members WHERE company_id = $1 AND user_id = $2 AND role = 'owner'`,
    [companyId, userId]
  );
  return members.length > 0;
}

/** Значения цены/срока услуги: только конечные неотрицательные числа. */
function isNonNegativeNumber(value) {
  if (value === undefined || value === null || value === '') return true;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0;
}

// ---------------------------------------------------------------------------
// PUBLIC
// ---------------------------------------------------------------------------

// GET /api/paid-services — публичный каталог активных услуг.
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, code, name, description, price, currency, duration_days, type, sort_order
       FROM paid_services
       WHERE is_active = true
       ORDER BY sort_order ASC, name ASC`
    );
    res.json({ services: rows });
  })
);

// POST /api/paid-services/:id/order (auth, owner компании).
// Баланс списывается внутри той же транзакции, что и активация услуги:
// при нехватке средств deductBalance бросает 400 и вся транзакция откатывается.
router.post(
  '/:id/order',
  auth,
  asyncHandler(async (req, res) => {
    const serviceId = req.params.id;
    const companyId = (req.body || {}).company_id;
    const listingId = (req.body || {}).listing_id || null;
    const seoSlug = (req.body || {}).seo_slug;
    const promoCode = (req.body || {}).promo_code;

    if (!companyId) return res.status(400).json({ error: 'company_id обязателен' });

    // Услуга должна существовать и быть активной.
    const { rows: svcRows } = await pool.query(
      `SELECT * FROM paid_services WHERE id = $1 AND is_active = true`,
      [serviceId]
    );
    const service = svcRows[0];
    if (!service) return res.status(404).json({ error: 'Услуга не найдена' });
    // Индивидуальные услуги (bump/highlight/story) нельзя покупать «для компании»
    // через этот путь — эффект создаётся только в /services/buy.
    if (service.target === 'individual') {
      return res.status(400).json({ error: 'Эта услуга не для компаний' });
    }

    // SEO-услуга требует slug; уникальность проверяем в транзакции под
    // advisory lock — иначе параллельные покупки дают 23505.
    let cleanSlug = null;
    if (service.requires_slug) {
      if (!seoSlug || String(seoSlug).trim().length < 3) {
        return res.status(400).json({ error: 'Введите URL-адрес для SEO-ссылки (минимум 3 символа, латиница)' });
      }
      cleanSlug = String(seoSlug).trim().toLowerCase().replace(/[^a-z0-9-]/g, '').replace(/-+/g, '-');
      if (cleanSlug !== String(seoSlug).trim()) {
        return res.status(400).json({ error: 'URL может содержать только латинские буквы, цифры и дефис' });
      }
    }

    // Только владелец компании может оформить услугу.
    const isAdmin = req.user.role === 'admin';
    if (!(await isCompanyOwner(companyId, req.user.id, isAdmin))) {
      return res.status(403).json({ error: 'Нет прав: услугу может оформить только владелец компании' });
    }

    // Отрицательная/нечисловая цена или срок ломали списание: отрицательная
    // цена увеличивала баланс, NaN превращался в «бесплатно навсегда».
    const price = Number(service.price);
    const durationDays = Number(service.duration_days);
    if (!Number.isFinite(price) || price < 0) {
      return res.status(400).json({ error: 'Некорректная стоимость услуги' });
    }
    if (!Number.isFinite(durationDays) || durationDays < 0) {
      return res.status(400).json({ error: 'Некорректный срок услуги' });
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000);
    const verificationFastTrack = VERIFIED_SERVICE_CODES.includes(service.code);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      if (cleanSlug) {
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [cleanSlug]);
        const taken = await client.query(
          `SELECT cso.id FROM company_service_orders cso
             JOIN paid_services ps ON ps.id = cso.service_id
            WHERE cso.seo_slug = $1 AND cso.status = 'active'
              AND cso.expires_at > now() AND ps.code = 'co_seo'
            FOR UPDATE OF cso`,
          [cleanSlug]
        );
        if (taken.rowCount) throw badRequest('Этот URL уже занят. Выберите другой.');
      }

      // Буст применяется только к объявлению заказчика: иначе можно купить
      // услугу своей компании и накрутить чужое объявление.
      if (service.type === 'boost' && listingId) {
        const { rows: listingRows } = await client.query(
          'SELECT company_id FROM listings WHERE id = $1',
          [listingId]
        );
        if (!listingRows[0] || listingRows[0].company_id !== companyId) {
          throw badRequest('Объявление не принадлежит указанной компании');
        }
      }

      // Промокод в той же транзакции, что и покупка.
      let payable = price;
      if (promoCode) {
        const promo = await consumePromoDiscountTx(
          { code: promoCode, userId: req.user.id, serviceCode: service.code, baseAmount: price },
          client
        );
        payable = promo.payable;
      }
      const profile = (await client.query('SELECT balance FROM profiles WHERE id = $1', [req.user.id])).rows[0];
      if (!profile) throw badRequest('Пользователь не найден');
      if (Number(profile.balance) < payable) {
        throw Object.assign(new Error(`Недостаточно средств. Нужно ${payable} ₽`), { status: 400 });
      }

      // Списание стоимости услуги (бросит 400 при нехватке средств → ROLLBACK).
      if (payable > 0) {
        await deductBalance(
          req.user.id,
          payable,
          `service_order:${serviceId}`,
          `Платная услуга: ${service.name}`,
          client
        );
      }

      // Создаём заказ и активируем услугу.
      const { rows } = await client.query(
        `INSERT INTO company_service_orders
           (company_id, service_id, profile_id, status, price, starts_at, expires_at,
            seo_slug, verification_fast_track)
         VALUES ($1, $2, $3, 'active', $4, now(), $5, $6, $7)
         RETURNING *`,
        [companyId, serviceId, req.user.id, payable, expiresAt, cleanSlug, verificationFastTrack]
      );

      // Реклама магазина: без этой строки услуга оплачивалась, но в блоке
      // «Шопы» магазин не появлялся. Логика идентична /services/buy-company.
      if (service.code === 'co_shop_promo') {
        const promoDays = Math.max(1, Math.round(durationDays));
        await client.query(
          `INSERT INTO company_shop_promotions
             (company_id, order_id, user_id, starts_at, expires_at, status)
           VALUES ($1, $2, $3, $4, $5, 'active')
           ON CONFLICT (company_id) DO UPDATE SET
             order_id = EXCLUDED.order_id,
             user_id = EXCLUDED.user_id,
             starts_at = EXCLUDED.starts_at,
             expires_at = GREATEST(company_shop_promotions.expires_at, now()) + ($6 || ' days')::interval,
             status = 'active',
             updated_at = now()`,
          [companyId, rows[0].id, req.user.id, now, expiresAt, promoDays]
        );
      }

      // Для boost-услуг с listing_id — создаём/обновляем буст объявления.
      if (service.type === 'boost' && listingId) {
        await client.query(
          `INSERT INTO company_boosts (listing_id, company_id, boost_type, expires_at, is_active)
           VALUES ($1, $2, $3, $4, true)
           ON CONFLICT (listing_id, boost_type) WHERE is_active DO UPDATE SET
             expires_at = GREATEST(company_boosts.expires_at, now()) + ($5 || ' days')::interval`,
          [
            listingId,
            companyId,
            service.code === 'boost_top' ? 'top'
              : service.code === 'highlight' ? 'highlight'
                : 'featured',
            expiresAt,
            Math.max(1, Math.round(durationDays)),
          ]
        );
      }

      await client.query('COMMIT');
      await createNotification({
        userId: req.user.id,
        type: 'payment',
        title: 'Услуга компании активирована',
        message: `Услуга «${service.name}» активирована до ${expiresAt.toLocaleDateString('ru-RU')}`
          + (verificationFastTrack
            ? '. Ускоренная проверка реквизитов: бейдж выставит администратор после проверки'
            : ''),
        link: '/dashboard/company',
      }).catch(() => {});
      res.status(201).json({ order: rows[0] });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

// GET /api/companies/:id/paid-services (owner) — активные услуги компании.
// Обработчик регистрируется в companies.js под /api/companies/:id/paid-services.
// Функция экспортируется, чтобы companies.js могла подключить её как GET-роут.
export async function listCompanyPaidServices(req, res) {
  const companyId = req.params.id;
  const isAdmin = req.user.role === 'admin';
  if (!(await isCompanyOwner(companyId, req.user.id, isAdmin))) {
    return res.status(403).json({ error: 'Нет прав: только владелец компании' });
  }

  const { rows } = await pool.query(
    `SELECT o.*, s.code, s.name, s.description, s.type, s.currency
     FROM company_service_orders o
     JOIN paid_services s ON s.id = o.service_id
     WHERE o.company_id = $1
       AND o.status IN ('active','pending')
     ORDER BY o.created_at DESC`,
    [companyId]
  );
  res.json({ orders: rows });
}

// Вспомогательный роут под /api/paid-services/company/:id (если кто-то
// обращается напрямую к общему роуту). Основной путь — /api/companies/:id/paid-services.
router.get(
  '/company/:id',
  auth,
  asyncHandler(listCompanyPaidServices)
);

// ---------------------------------------------------------------------------
// ADMIN — управление каталогом услуг (монтируется как /api/admin/paid-services)
// ---------------------------------------------------------------------------
const admin = express.Router();
admin.use(auth, adminOnly);

// GET /api/admin/paid-services — все услуги (включая неактивные).
admin.get(
  '/',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT * FROM paid_services ORDER BY sort_order ASC, name ASC`
    );
    res.json({ services: rows });
  })
);

// POST /api/admin/paid-services — создать услугу.
admin.post(
  '/',
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    if (!b.code || !b.name) {
      return res.status(400).json({ error: 'code и name обязательны' });
    }
    if (!isNonNegativeNumber(b.price) || !isNonNegativeNumber(b.duration_days)) {
      return res.status(400).json({ error: 'price и duration_days должны быть неотрицательными числами' });
    }
    const { rows } = await pool.query(
      `INSERT INTO paid_services
         (code, name, description, price, currency, duration_days, type, is_active, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING *`,
      [
        b.code,
        b.name,
        b.description || '',
        Number(b.price) || 0,
        b.currency || 'RUB',
        Number(b.duration_days) || 0,
        b.type || 'one_time',
        b.is_active !== false,
        Number(b.sort_order) || 0,
      ]
    );
    res.status(201).json({ service: rows[0] });
  })
);

// PATCH /api/admin/paid-services/:id — изменить услугу.
admin.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    if (!isNonNegativeNumber(b.price) || !isNonNegativeNumber(b.duration_days)) {
      return res.status(400).json({ error: 'price и duration_days должны быть неотрицательными числами' });
    }
    const { rows } = await pool.query(
      `UPDATE paid_services SET
         name = COALESCE($2, name),
         description = COALESCE($3, description),
         price = COALESCE($4, price),
         currency = COALESCE($5, currency),
         duration_days = COALESCE($6, duration_days),
         type = COALESCE($7, type),
         is_active = COALESCE($8, is_active),
         sort_order = COALESCE($9, sort_order),
         updated_at = now()
       WHERE id = $1 RETURNING *`,
      [
        req.params.id,
        b.name,
        b.description,
        b.price !== undefined ? Number(b.price) : undefined,
        b.currency,
        b.duration_days !== undefined ? Number(b.duration_days) : undefined,
        b.type,
        b.is_active,
        b.sort_order !== undefined ? Number(b.sort_order) : undefined,
      ]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Услуга не найдена' });
    res.json({ service: rows[0] });
  })
);

// DELETE /api/admin/paid-services/:id — удалить услугу.
admin.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const { rowCount } = await pool.query(`DELETE FROM paid_services WHERE id = $1`, [req.params.id]);
    if (rowCount === 0) return res.status(404).json({ error: 'Услуга не найдена' });
    res.json({ ok: true });
  })
);

// Обратная совместимость: /api/paid-services/admin/* продолжает работать.
router.use('/admin', admin);

// Админский роутер монтируется отдельно в app.js по /api/admin/paid-services.
// Если туда монтировать весь `router`, публичный GET '/' перехватывает запрос
// и отдаёт каталог без is_active — из-за этого админка показывала все услуги
// «Неактивна» и могла выключить их при сохранении формы.
export const paidServicesAdminRoutes = admin;

export default router;