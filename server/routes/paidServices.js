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
import { isShopDomainsEnabled } from '../shopDomainsEnabled.js';
import { createCompanyPackageOrderTx } from './userServices.js';

const router = express.Router();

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
    // Поштучные услуги компаний (target = 'company') из публичного каталога
    // убраны: компаниям продаются только пакеты.
    const { rows } = await pool.query(
      `SELECT id, code, name, description, price, currency, duration_days, type, target, sort_order
       FROM paid_services
       WHERE is_active = true AND target IN ('individual', 'package')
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
    // Адрес магазина оформляется только через /services/domain/buy:
    // здесь деньги списались бы без заявки и без эффекта.
    if (['co_domain_rent', 'co_domain_buy'].includes(service.code)) {
      if (!(await isShopDomainsEnabled())) {
        return res.status(403).json({ error: 'Услуга адресов магазинов временно недоступна' });
      }
      return res.status(400).json({ error: 'Адрес магазина оформляется в разделе «Поддомен магазина»' });
    }
    // Индивидуальные услуги (bump/highlight/story) нельзя покупать «для компании»
    // через этот путь — эффект создаётся только в /services/buy.
    if (service.target === 'individual') {
      return res.status(400).json({ error: 'Эта услуга не для компаний' });
    }
    // Поштучные услуги компаний убраны из продажи: остались только пакеты.
    if (service.target !== 'package') {
      return res.status(400).json({ error: 'Поштучные услуги для компаний отключены. Выберите пакет в разделе «Для компаний».' });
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

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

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
        throw badRequest(`Недостаточно средств. Нужно ${payable} ₽, на балансе ${Number(profile.balance)} ₽`);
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

      // Создаём заказ пакета: SEO slug, продление, дочерние услуги и бусты
      // активируются в этой же транзакции.
      const { order, expiresAt, fastTrackIncluded } = await createCompanyPackageOrderTx(client, {
        svc: service,
        companyId,
        userId: req.user.id,
        seoSlug,
        payable,
      });

      await client.query('COMMIT');
      await createNotification({
        userId: req.user.id,
        type: 'payment',
        title: 'Пакет компании активирован',
        message: `Пакет «${service.name}» активирован до ${expiresAt.toLocaleDateString('ru-RU')}`
          + (fastTrackIncluded
            ? '. Ускоренная проверка реквизитов: бейдж выставит администратор после проверки'
            : ''),
        link: '/dashboard/company',
      }).catch(() => {});
      res.status(201).json({ order });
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
       AND o.parent_order_id IS NULL
       AND NOT (o.price = 0 AND s.target = 'company')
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