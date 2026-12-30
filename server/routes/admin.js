import express from 'express';
import bcrypt from 'bcryptjs';
import pool from '../db.js';
import { signDocumentList } from '../lib/privateFiles.js';
import { auth, adminOnly, asyncHandler } from '../auth.js';
import { getProviderByCode } from '../payments.js';
import { adjustBalance } from '../balance.js';
import { isSafeDealsEnabled } from '../safeDealsEnabled.js';

import {
  listCampaigns, createCampaign, updateCampaign, deleteCampaign,
} from '../promos.js';
import { badRequest, HttpError, isUuid } from '../errors.js';
import { createNotification } from '../notifications.js';
import { disconnectUser } from '../ws.js';
import { resolveComplaintAction } from './operator.js';
import { isShopDomainsEnabled } from '../shopDomainsEnabled.js';
import { syncShopDomainsTls } from '../shopDomainsTls.js';
import { clientIp, logStaffAction } from '../audit.js';
import { notifySavedSearches } from '../savedSearchNotifier.js';
import { collectHealth } from '../systemHealth.js';
import { listCronJobs, runCronJob } from '../cronRegistry.js';
import { normalizeNewAccountInput } from '../adminAccounts.js';

const router = express.Router();
router.use(auth, adminOnly);

// Allowed provider codes — ONLY these 5 may exist.
const ALLOWED_PROVIDER_CODES = new Set(['yoomoney', 'yookassa', 'robokassa', 'tbank', 'lava']);

// GET /api/admin/dashboard — counts
router.get(
  '/dashboard',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT
        (SELECT COUNT(*)::int FROM profiles) AS total_users,
        (SELECT COUNT(*)::int FROM profiles WHERE role = 'business') AS business_users,
        (SELECT COUNT(*)::int FROM listings) AS total_listings,
        (SELECT COUNT(*)::int FROM listings WHERE status = 'pending') AS pending_listings,
        (SELECT COUNT(*)::int FROM listings WHERE status IN ('active','boosted')) AS active_listings,
        (SELECT COUNT(*)::int FROM companies) AS total_companies,
        (SELECT COUNT(*)::int FROM conversations) AS total_conversations,
        (SELECT COUNT(*)::int FROM messages) AS total_messages`
    );
    res.json({ dashboard: rows[0] });
  })
);

// GET /api/admin/health — состояние системы (память, диск, БД, загрузки).
router.get(
  '/health',
  asyncHandler(async (_req, res) => {
    res.json(await collectHealth());
  })
);

// GET /api/admin/cron — фоновые задачи и состояние в текущей сессии.
router.get('/cron', (_req, res) => {
  res.json({ jobs: listCronJobs() });
});

// POST /api/admin/cron/:id/run — запустить задачу вручную.
router.post(
  '/cron/:id/run',
  asyncHandler(async (req, res) => {
    const result = await runCronJob(req.params.id);
    if (!result) return res.status(404).json({ error: 'Задача не найдена' });
    res.json(result);
  })
);

// GET /api/admin/stats — statistics & dashboard
// onlineNow: active sessions (last_seen within last 15 minutes, not revoked, not expired)
// waiting:   pending orders / listings on moderation / open disputes
// registrations: new users today / week / month
// transactionsWeek: order + payment transaction count & sum over the last 7 days
// listingsByStatus: active / moderation / blocked / completed
// complaints & reviews: aggregated counters + brief lists
router.get(
  '/stats',
  asyncHandler(async (req, res) => {
    const stats = await pool.query(`
      SELECT
        (SELECT COUNT(*)::int FROM sessions
          WHERE revoked_at IS NULL AND expires_at > now()
            AND last_seen >= now() - interval '15 minutes') AS online_now,
        (SELECT COUNT(*)::int FROM listings WHERE status IN ('pending','draft')) AS pending_listings,
        (SELECT COUNT(*)::int FROM disputes WHERE status = 'open') AS open_disputes,
        (SELECT COUNT(*)::int FROM profiles WHERE created_at >= CURRENT_DATE) AS reg_today,
        (SELECT COUNT(*)::int FROM profiles WHERE created_at >= CURRENT_DATE - interval '7 days') AS reg_week,
        (SELECT COUNT(*)::int FROM profiles WHERE created_at >= CURRENT_DATE - interval '30 days') AS reg_month,
        (SELECT COUNT(*)::int FROM payment_transactions WHERE created_at >= now() - interval '7 days') AS payments_week_count,
        (SELECT COALESCE(SUM(amount),0)::numeric(12,2) FROM payment_transactions WHERE created_at >= now() - interval '7 days') AS payments_week_sum,
        (SELECT COUNT(*)::int FROM listings WHERE status IN ('active','boosted')) AS listings_active,
        (SELECT COUNT(*)::int FROM listings WHERE status IN ('pending','draft')) AS listings_moderation,
        (SELECT COUNT(*)::int FROM listings WHERE status = 'blocked') AS listings_blocked,
        (SELECT COUNT(*)::int FROM listings WHERE status = 'completed') AS listings_completed,
        (SELECT COUNT(*)::int FROM complaints WHERE status = 'open') AS complaints_open,
        (SELECT COUNT(*)::int FROM complaints) AS complaints_total,
        (SELECT COUNT(*)::int FROM reviews) AS reviews_total,
        (SELECT COALESCE(AVG(rating),0)::numeric(3,1) FROM reviews) AS reviews_avg,
        -- Алиасы, которые ожидает мобильная админ-панель (AdminPanelScreen).
        (SELECT COUNT(*)::int FROM profiles) AS total_users,
        (SELECT COUNT(*)::int FROM listings) AS total_listings,
        (SELECT COALESCE(SUM(pt.amount),0)::numeric(12,2) FROM payment_transactions pt WHERE pt.status = 'paid') AS total_revenue,
        (SELECT COALESCE(SUM(pt.amount),0)::numeric(12,2) FROM payment_transactions pt
           WHERE pt.status = 'paid' AND pt.created_at >= now() - interval '30 days') AS month_revenue,
        (SELECT COUNT(*)::int FROM conversations WHERE is_support = true AND ticket_status = 'open') AS open_tickets,
        (SELECT COUNT(*)::int FROM conversations WHERE is_support = true AND created_at >= CURRENT_DATE) AS today_tickets
    `);

    const pendingListings = await pool.query(
      `SELECT l.id, l.title, l.slug, l.price, l.currency, l.status, l.city, l.images,
              l.created_at, l.is_shop_product, p.name AS user_name,
              us.media_url AS story_media_url, us.cover_image AS story_cover_image
       FROM listings l
       LEFT JOIN profiles p ON p.id = l.user_id
       LEFT JOIN LATERAL (
         SELECT media_url, cover_image FROM user_stories
          WHERE listing_id = l.id ORDER BY created_at DESC LIMIT 1
       ) us ON true
       WHERE l.status IN ('pending','draft')
       ORDER BY l.created_at DESC LIMIT 50`
    );
    // Безопасные сделки выключены → споры не показываем даже исторические.
    const safeDealsEnabled = await isSafeDealsEnabled();
    const openDisputes = safeDealsEnabled
      ? await pool.query(
          `SELECT d.id, d.reason, d.created_at
           FROM disputes d
           WHERE d.status = 'open'
           ORDER BY d.created_at DESC LIMIT 50`
        )
      : { rows: [] };

    const s = stats.rows[0];
    res.json({
      onlineNow: s.online_now ?? 0,
      waiting: {
        pendingListings: s.pending_listings ?? 0,
        openDisputes: safeDealsEnabled ? (s.open_disputes ?? 0) : 0,
      },
      registrations: {
        today: s.reg_today ?? 0,
        week: s.reg_week ?? 0,
        month: s.reg_month ?? 0,
      },
      transactionsWeek: {
        paymentsCount: s.payments_week_count ?? 0,
        paymentsSum: s.payments_week_sum ?? 0,
        count: s.payments_week_count ?? 0,
        sum: Number(s.payments_week_sum ?? 0),
      },
      listingsByStatus: {
        active: s.listings_active ?? 0,
        moderation: s.listings_moderation ?? 0,
        blocked: s.listings_blocked ?? 0,
        completed: s.listings_completed ?? 0,
      },
      complaints: {
        open: s.complaints_open ?? 0,
        total: s.complaints_total ?? 0,
      },
      reviews: {
        total: s.reviews_total ?? 0,
        avgRating: Number(s.reviews_avg ?? 0),
      },
      // Плоские алиасы для мобильной админ-панели (AdminPanelScreen ожидает
      // totalUsers/totalListings/totalOrders/totalRevenue/monthRevenue/
      // openTickets/todayTickets/disputes, а не вложенные структуры).
      totalUsers: s.total_users ?? 0,
      totalListings: s.total_listings ?? 0,
      activeListings: s.listings_active ?? 0,
      totalRevenue: Number(s.total_revenue ?? 0),
      monthRevenue: Number(s.month_revenue ?? 0),
      openTickets: s.open_tickets ?? 0,
      todayTickets: s.today_tickets ?? 0,
      disputes: safeDealsEnabled ? (s.open_disputes ?? 0) : 0,
      openDisputes: safeDealsEnabled ? (s.open_disputes ?? 0) : 0,
      safeDealsEnabled,
      pendingListingsList: pendingListings.rows,
      openDisputesList: openDisputes.rows,
    });
  })
);

// POST /api/admin/users — быстрое создание аккаунта администратором.
// Используется для оперативного создания сотрудников поддержки, админов и
// обычных пользователей из веб-админки. Email сразу подтверждён, чтобы
// сотрудник мог войти без письма; пароль возвращается администратору один раз
// (в БД хранится только bcrypt-хэш).
router.post(
  '/users',
  asyncHandler(async (req, res) => {
    const parsed = normalizeNewAccountInput(req.body);
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    const { email, password, role, name, phone } = parsed.value;

    const existing = await pool.query(
      'SELECT id FROM profiles WHERE lower(email) = lower($1) LIMIT 1',
      [email]
    );
    if (existing.rowCount > 0) {
      return res.status(409).json({ error: 'Пользователь с таким email уже существует' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    let created;
    try {
      const { rows } = await pool.query(
        `INSERT INTO profiles
           (email, password_hash, name, phone, role, email_verified, email_verified_at, is_blocked)
         VALUES ($1, $2, $3, $4, $5, true, now(), false)
         RETURNING id, email, name, phone, role, business_name, is_blocked, verified,
                   phone_verified, rating, balance, held_amount, email_verified, created_at`,
        [email, passwordHash, name, phone, role]
      );
      created = rows[0];
    } catch (err) {
      // Гонка двух параллельных запросов на один email: уникальный индекс
      // profiles_email_unique(lower(email)) вернёт 23505.
      if (err?.code === '23505') {
        return res.status(409).json({ error: 'Пользователь с таким email уже существует' });
      }
      throw err;
    }

    await logStaffAction({
      actor: req.user,
      action: 'staff.create',
      entityType: 'staff',
      entityId: created.id,
      details: { email: created.email, role: created.role, name: created.name },
      ip: clientIp(req),
    });

    res.status(201).json({ user: created });
  })
);

// GET /api/admin/users — list users (search q, filter role/blocked, total)
router.get(
  '/users',
  asyncHandler(async (req, res) => {
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
    const q = String(req.query.q ?? req.query.search ?? '').trim();
    const role = String(req.query.role || '').trim();
    const blocked = String(req.query.blocked || '').trim();
    const where = [];
    const params = [];
    if (q) {
      params.push(`%${q}%`);
      const p = `$${params.length}`;
      where.push(`(p.name ILIKE ${p} OR p.email ILIKE ${p} OR COALESCE(p.phone, '') ILIKE ${p} OR COALESCE(p.business_name, '') ILIKE ${p})`);
    }
    if (['user', 'business', 'admin', 'operator', 'senior_operator'].includes(role)) {
      params.push(role);
      where.push(`p.role = $${params.length}`);
    }
    if (blocked === 'true' || blocked === '1') where.push('p.is_blocked = true');
    else if (blocked === 'false' || blocked === '0') where.push('p.is_blocked = false');
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (await pool.query(
      `SELECT count(*)::int AS n FROM profiles p ${whereSql}`,
      params
    )).rows[0].n;
    const paging = [...params, limit, offset];
    const { rows } = await pool.query(
      `SELECT p.id, p.email, p.name, p.phone, p.role, p.business_name, p.is_blocked,
              p.verified, p.phone_verified, p.rating, p.balance, p.held_amount, p.created_at
       FROM profiles p
       ${whereSql}
       ORDER BY p.created_at DESC
       LIMIT $${paging.length - 1} OFFSET $${paging.length}`,
      paging
    );
    res.json({ users: rows, total });
  })
);

// PATCH /api/admin/users/:id — update role / is_blocked
router.patch(
  '/users/:id',
  asyncHandler(async (req, res) => {
    const current = await pool.query('SELECT * FROM profiles WHERE id = $1', [req.params.id]);
    if (current.rowCount === 0) return res.status(404).json({ error: 'Пользователь не найден' });
    const row = current.rows[0];

    const allowedRoles = new Set(['user', 'business', 'admin', 'operator', 'senior_operator']);
    const role = req.body?.role ?? row.role;
    if (!allowedRoles.has(role)) {
      return res.status(400).json({ error: 'Недопустимая роль' });
    }
    const is_blocked = req.body?.is_blocked ?? row.is_blocked;
    const verified = req.body?.verified ?? row.verified;
    const phone_verified = req.body?.phone_verified ?? row.phone_verified;
    const client = await pool.connect();
    let updated;
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `UPDATE profiles
         SET role = $1, is_blocked = $2, verified = $3, phone_verified = $4
         WHERE id = $5
         RETURNING id, email, name, phone, role, business_name, is_blocked,
                   verified, phone_verified, rating, balance, held_amount, created_at`,
        [role, is_blocked, verified, phone_verified, req.params.id]
      );
      updated = result.rows[0];

      // Блокировка или смена роли должна действовать немедленно: отзываем
      // все сессии и разрываем WS, иначе старые JWT/сокеты продолжают работать
      // до истечения срока. Ранее это делал только /users/:id/block.
      if (is_blocked || role !== row.role) {
        await client.query(
          'UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
          [req.params.id]
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    if (is_blocked || role !== row.role) disconnectUser(req.params.id);
    res.json({ user: updated });
  })
);

// Сообщает продавцу о результате модерации. Раньше объявление молча
// появлялось/исчезало из каталога без уведомления. Ошибки канала не должны
// ломать саму модерацию.
const MODERATION_MESSAGES = {
  active: ['Объявление одобрено', 'Ваше объявление прошло модерацию и опубликовано'],
  rejected: ['Объявление отклонено', 'Ваше объявление не прошло модерацию. Отредактируйте и отправьте снова'],
  blocked: ['Объявление заблокировано', 'Ваше объявление заблокировано администратором'],
};
async function notifyListingModerated(listing) {
  const msg = MODERATION_MESSAGES[listing?.status];
  if (!msg || !listing?.user_id) return;
  try {
    await createNotification({
      userId: listing.user_id,
      type: 'listing',
      title: msg[0],
      message: `«${listing.title}»: ${msg[1]}`,
      link: `/product/${listing.slug}`,
    });
  } catch {
    /* уведомление не должно ломать модерацию */
  }
}

/**
 * Новый товар одобренной компании — уведомляем подписчиков магазина.
 * Вызывается только при первом переходе объявления в публичный статус,
 * чтобы повторные правки не засыпали пользователей.
 */
async function notifyShopSubscribers(listing, previousStatus) {
  const nowPublic = ['active', 'boosted'].includes(listing?.status);
  const wasPublic = ['active', 'boosted'].includes(previousStatus);
  if (!nowPublic || wasPublic || !listing?.company_id) return;
  try {
    const { rows: company } = await pool.query('SELECT slug, name FROM companies WHERE id = $1', [listing.company_id]);
    const shop = company[0];
    if (!shop) return;
    const { rows: subscribers } = await pool.query(
      'SELECT user_id FROM company_subscribers WHERE company_id = $1',
      [listing.company_id]
    );
    for (const sub of subscribers) {
      if (sub.user_id === listing.user_id) continue;
      await createNotification({
        userId: sub.user_id,
        type: 'shop',
        title: `Новый товар в «${shop.name}»`,
        message: listing.title,
        link: `/company/${shop.slug}?item=${encodeURIComponent(listing.slug)}`,
      }).catch(() => {});
    }
  } catch {
    /* уведомление не должно ломать модерацию */
  }
}

// GET /api/admin/listings — все объявления и товары шопов (фильтры status/search, total)
router.get(
  '/listings',
  asyncHandler(async (req, res) => {
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
    const status = String(req.query.status || '').trim();
    const q = String(req.query.q ?? req.query.search ?? '').trim();
    const where = [];
    const params = [];
    if (status && status !== 'all') {
      if (status === 'moderation') {
        where.push(`l.status IN ('pending','draft')`);
      } else if (status === 'active') {
        where.push(`l.status IN ('active','boosted')`);
      } else if (['pending', 'draft', 'blocked', 'completed', 'rejected', 'boosted'].includes(status)) {
        params.push(status);
        where.push(`l.status = $${params.length}`);
      }
    }
    if (q) {
      params.push(`%${q}%`);
      const p = `$${params.length}`;
      where.push(`(l.title ILIKE ${p} OR l.slug ILIKE ${p} OR COALESCE(p.name, '') ILIKE ${p})`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (await pool.query(
      `SELECT count(*)::int AS n FROM listings l LEFT JOIN profiles p ON p.id = l.user_id ${whereSql}`,
      params
    )).rows[0].n;
    const paging = [...params, limit, offset];
    const { rows } = await pool.query(
      `SELECT l.*, p.name AS user_name, c.name AS category_name,
              us.media_url AS story_media_url, us.cover_image AS story_cover_image
       FROM listings l
       LEFT JOIN profiles p ON p.id = l.user_id
       LEFT JOIN categories c ON c.id = l.category_id
       LEFT JOIN LATERAL (
         SELECT media_url, cover_image FROM user_stories
          WHERE listing_id = l.id ORDER BY created_at DESC LIMIT 1
       ) us ON true
       ${whereSql}
       ORDER BY l.created_at DESC
       LIMIT $${paging.length - 1} OFFSET $${paging.length}`,
      paging
    );
    res.json({ listings: rows, total });
  })
);

/** История решений модератора — отдельная таблица, а не только текущий статус. */
async function logModerationEvent(listingId, fromStatus, toStatus, actorId, reason = '') {
  if (fromStatus === toStatus) return;
  await pool.query(
    `INSERT INTO listing_moderation_events (listing_id, from_status, to_status, actor_id, reason)
     VALUES ($1,$2,$3,$4,$5)`,
    [listingId, fromStatus, toStatus, actorId || null, String(reason || '').slice(0, 1000)]
  );
}

// PATCH /api/admin/listings/:id — update status
router.patch(
  '/listings/:id',
  asyncHandler(async (req, res) => {
    const { status, reason } = req.body || {};
    if (!status) return res.status(400).json({ error: 'status обязателен' });
    const allowedStatuses = new Set([
      'active', 'pending', 'draft', 'blocked', 'completed', 'rejected', 'boosted'
    ]);
    if (!allowedStatuses.has(status)) {
      return res.status(400).json({ error: 'Недопустимый статус' });
    }
    if (status === 'rejected' && !String(reason || '').trim()) {
      return res.status(400).json({ error: 'Укажите причину отклонения' });
    }
    const before = await pool.query('SELECT status FROM listings WHERE id = $1', [req.params.id]);
    const { rows } = await pool.query(
      `UPDATE listings SET status = $1 WHERE id = $2 RETURNING *`,
      [status, req.params.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Объявление не найдено' });
    await logModerationEvent(req.params.id, before.rows[0]?.status, status, req.user?.id, reason);
    await notifyListingModerated(rows[0]);
    await notifyShopSubscribers(rows[0], before.rows[0]?.status);
    // Новое активное объявление может подходить под сохранённые поиски
    // пользователей (подписка на поиск) — уведомляем, не блокируя ответ.
    if (['active', 'boosted'].includes(status) && !['active', 'boosted'].includes(before.rows[0]?.status)) {
      notifySavedSearches(rows[0]).catch(() => {});
    }
    res.json({ listing: rows[0] });
  })
);

// DELETE /api/admin/listings/:id
router.delete(
  '/listings/:id',
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Некорректный id' });
    const { rowCount } = await pool.query('DELETE FROM listings WHERE id = $1', [req.params.id]);
    if (rowCount === 0) return res.status(404).json({ error: 'Объявление не найдено' });
    res.json({ message: 'Объявление удалено' });
  })
);

// POST /api/admin/listings/:id/feature — toggle is_featured
router.post(
  '/listings/:id/feature',
  asyncHandler(async (req, res) => {
    // Раньше featured_until вычислялся от СТАРОГО is_featured: при включении
    // флага в том же UPDATE он оставался NULL, и объявление не попадало в
    // ленту «Рекомендуем» (там условие featured_until > now()).
    const { rows } = await pool.query(
      `UPDATE listings
          SET is_featured = NOT COALESCE(is_featured, false),
              featured_until = CASE WHEN COALESCE(is_featured, false)
                                    THEN NULL
                                    ELSE NOW() + INTERVAL '30 days' END
        WHERE id = $1
        RETURNING id, is_featured, featured_until`,
      [req.params.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Объявление не найдено' });
    res.json({ listing: rows[0] });
  })
);

// POST /api/admin/listings/:id/status — update listing status
router.post(
  '/listings/:id/status',
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Некорректный id' });
    const { status, reason } = req.body || {};
    if (!status) return res.status(400).json({ error: 'status обязателен' });
    const allowed = new Set(['active', 'pending', 'draft', 'blocked', 'completed', 'rejected', 'boosted']);
    if (!allowed.has(status)) return res.status(400).json({ error: 'Недопустимый статус' });
    if (status === 'rejected' && !String(reason || '').trim()) {
      return res.status(400).json({ error: 'Укажите причину отклонения' });
    }
    const before = await pool.query('SELECT status FROM listings WHERE id = $1', [req.params.id]);
    const { rows } = await pool.query(
      'UPDATE listings SET status = $1 WHERE id = $2 RETURNING *',
      [status, req.params.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Объявление не найдено' });
    await logModerationEvent(req.params.id, before.rows[0]?.status, status, req.user?.id, reason);
    await notifyListingModerated(rows[0]);
    await notifyShopSubscribers(rows[0], before.rows[0]?.status);
    if (['active', 'boosted'].includes(status) && !['active', 'boosted'].includes(before.rows[0]?.status)) {
      notifySavedSearches(rows[0]).catch(() => {});
    }
    res.json({ listing: rows[0] });
  })
);

// POST /api/admin/users/:id/block — toggle is_blocked
router.post(
  '/users/:id/block',
  asyncHandler(async (req, res) => {
    const { blocked } = req.body || {};
    const { rows } = await pool.query(
      `UPDATE profiles
          SET is_blocked = $1,
              -- Разблокировка обнуляет страйки: иначе аккаунт заблокируется
              -- снова при следующей же подтверждённой жалобе.
              strikes = CASE WHEN $1 THEN strikes ELSE 0 END
        WHERE id = $2
        RETURNING id, email, name, role, is_blocked, strikes`,
      [!!blocked, req.params.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Пользователь не найден' });

    if (!!blocked) {
      // A JWT stays valid until expiry: revoke every server-side session so the
      // ban cannot be bypassed by replaying an already issued token.
      await pool.query(
        `UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
        [req.params.id]
      );
    }
    // Both ban and unban change the state the WS handshake relies on — drop
    // old sockets so the client reconnects with the current role/block state.
    disconnectUser(req.params.id);

    res.json({ user: rows[0] });
  })
);

// GET /api/admin/companies — all companies (filter by status, search q, total)
router.get(
  '/companies',
  asyncHandler(async (req, res) => {
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
    const status = req.query.status ? String(req.query.status) : null;
    const q = String(req.query.q ?? req.query.search ?? '').trim();
    const where = [];
    const params = [];
    if (status) {
      params.push(status);
      where.push(`c.status = $${params.length}`);
    }
    if (q) {
      params.push(`%${q}%`);
      const p = `$${params.length}`;
      where.push(`(c.name ILIKE ${p} OR COALESCE(c.inn, '') ILIKE ${p} OR COALESCE(p.name, '') ILIKE ${p})`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (await pool.query(
      `SELECT count(*)::int AS n FROM companies c LEFT JOIN profiles p ON p.id = c.user_id ${whereSql}`,
      params
    )).rows[0].n;
    const paging = [...params, limit, offset];
    const { rows } = await pool.query(
      `SELECT c.*, p.name AS owner_name,
              (SELECT COUNT(*)::int FROM listings l WHERE l.company_id = c.id AND l.status IN ('active','boosted')) AS listings_count
       FROM companies c
       LEFT JOIN profiles p ON p.id = c.user_id
       ${whereSql}
       ORDER BY c.created_at DESC
       LIMIT $${paging.length - 1} OFFSET $${paging.length}`,
      paging
    );
    res.json({ companies: rows, total });
  })
);

// GET /api/admin/companies/pending — companies awaiting moderation
router.get(
  '/companies/pending',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT c.*, p.name AS owner_name,
              (SELECT COUNT(*)::int FROM listings l WHERE l.company_id = c.id AND l.status IN ('active','boosted')) AS listings_count
       FROM companies c
       LEFT JOIN profiles p ON p.id = c.user_id
       WHERE c.status = 'pending'
       ORDER BY c.created_at DESC`
    );
    res.json({ companies: rows });
  })
);

// =========================================================
// Реальная верификация компаний (только админ, router.use(auth, adminOnly))
//
// GET    /companies/verification/pending            — очередь заявок
// GET    /companies/verification/history            — история решений
// GET    /companies/verification/:companyId         — детали компании
// POST   /companies/verification/:companyId/approve — одобрить
// POST   /companies/verification/:companyId/reject  — отклонить с причиной
// =========================================================

export function parseVerificationPagination(query = {}) {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(query.limit, 10) || 20));
  return { page, limit, offset: (page - 1) * limit };
}

export function normalizeRejectReason(raw) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  return s && s.length <= 2000 ? s : null;
}

// GET /api/admin/companies/verification/pending — очередь с данными компании.
router.get(
  '/companies/verification/pending',
  asyncHandler(async (req, res) => {
    const { page, limit, offset } = parseVerificationPagination(req.query);
    const total = (await pool.query(
      `SELECT count(*)::int AS n FROM company_verification_requests WHERE status = 'pending'`
    )).rows[0].n;
    const { rows } = await pool.query(
      `SELECT r.*,
              c.name AS company_name, c.slug AS company_slug, c.logo AS company_logo,
              c.status AS company_status, c.is_active AS company_is_active,
              c.verification_status AS company_verification_status,
              p.name AS owner_name, p.email AS owner_email,
              EXISTS (
                SELECT 1 FROM company_service_orders o
                JOIN paid_services s ON s.id = o.service_id
                WHERE o.company_id = c.id
                  AND s.code IN ('co_verified', 'verified_seller')
                  AND (o.verification_fast_track = true OR o.status = 'active')
                  AND o.expires_at > now()
              ) AS has_fast_track
         FROM company_verification_requests r
         JOIN companies c ON c.id = r.company_id
         LEFT JOIN profiles p ON p.id = c.user_id
        WHERE r.status = 'pending'
        -- Оплаченная «ускоренная проверка» действительно поднимает заявку
        -- в очереди, а не просто рисует бейдж в админке.
        ORDER BY has_fast_track DESC, r.submitted_at ASC, r.id ASC
        LIMIT $1 OFFSET $2`,
      [limit, offset]
    );
    res.json({ requests: rows, total, page, limit, pages: Math.ceil(total / limit) });
  })
);

// GET /api/admin/companies/verification/history — все решения (approved/rejected).
router.get(
  '/companies/verification/history',
  asyncHandler(async (req, res) => {
    const { page, limit, offset } = parseVerificationPagination(req.query);
    const status = ['approved', 'rejected'].includes(req.query.status) ? req.query.status : null;
    const where = ['r.status IN (\'approved\',\'rejected\')'];
    const params = [];
    if (status) {
      params.push(status);
      where.push(`r.status = $${params.length}`);
    }
    if (req.query.company_id) {
      if (!isUuid(String(req.query.company_id))) return res.status(400).json({ error: 'Некорректный company_id' });
      params.push(req.query.company_id);
      where.push(`r.company_id = $${params.length}`);
    }
    const clause = where.join(' AND ');
    const total = (await pool.query(
      `SELECT count(*)::int AS n FROM company_verification_requests r WHERE ${clause}`,
      params
    )).rows[0].n;
    const { rows } = await pool.query(
      `SELECT r.*,
              c.name AS company_name, c.slug AS company_slug,
              c.verification_status AS company_verification_status,
              rev.name AS reviewed_by_name
         FROM company_verification_requests r
         JOIN companies c ON c.id = r.company_id
         LEFT JOIN profiles rev ON rev.id = r.reviewed_by
        WHERE ${clause}
        ORDER BY COALESCE(r.reviewed_at, r.submitted_at) DESC, r.id DESC
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    );
    res.json({ requests: rows, total, page, limit, pages: Math.ceil(total / limit) });
  })
);

// GET /api/admin/companies/verification/:companyId — детали + все заявки компании.
router.get(
  '/companies/verification/:companyId',
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.companyId)) return res.status(400).json({ error: 'Некорректный company_id' });
    const company = (await pool.query(
      `SELECT c.*, p.name AS owner_name, p.email AS owner_email
         FROM companies c LEFT JOIN profiles p ON p.id = c.user_id
        WHERE c.id = $1`,
      [req.params.companyId]
    )).rows[0];
    if (!company) return res.status(404).json({ error: 'Компания не найдена' });
    const { rows } = await pool.query(
      `SELECT r.*, rev.name AS reviewed_by_name
         FROM company_verification_requests r
         LEFT JOIN profiles rev ON rev.id = r.reviewed_by
        WHERE r.company_id = $1
        ORDER BY r.submitted_at DESC, r.created_at DESC`,
      [req.params.companyId]
    );
    // Документы лежат приватно: отдаём админке короткоживущие подписанные ссылки.
    res.json({
      company,
      requests: rows.map((r) => ({ ...r, documents: signDocumentList(r.documents) })),
    });
  })
);

// POST /api/admin/companies/verification/:companyId/approve
router.post(
  '/companies/verification/:companyId/approve',
  asyncHandler(async (req, res) => {
    const companyId = req.params.companyId;
    if (!isUuid(companyId)) return res.status(400).json({ error: 'Некорректный company_id' });
    const client = await pool.connect();
    let approved;
    let companyContext = null;
    try {
      await client.query('BEGIN');
      const company = (await client.query(
        'SELECT * FROM companies WHERE id = $1 FOR UPDATE', [companyId]
      )).rows[0];
      if (!company) throw new HttpError(404, 'Компания не найдена');
      companyContext = company;
      const request = (await client.query(
        `SELECT * FROM company_verification_requests
          WHERE company_id = $1 AND status = 'pending' FOR UPDATE`,
        [companyId]
      )).rows[0];
      if (!request) {
        throw new HttpError(
          company.verification_status === 'approved' ? 409 : 404,
          company.verification_status === 'approved'
            ? 'Компания уже проверена'
            : 'Активная заявка на проверку не найдена'
        );
      }
      approved = (await client.query(
        `UPDATE company_verification_requests
            SET status = 'approved', reviewed_at = now(), reviewed_by = $2, updated_at = now()
          WHERE id = $1 RETURNING *`,
        [request.id, req.user.id]
      )).rows[0];
      const updatedCompany = (await client.query(
        `UPDATE companies
            SET verification_status = 'approved', is_verified = true,
                verified_at = now(), verified_by = $2, updated_at = now()
          WHERE id = $1 RETURNING *`,
        [companyId, req.user.id]
      )).rows[0];
      await client.query('COMMIT');
      res.json({ request: approved, company: updatedCompany });
    } catch (err) {
      await client.query('ROLLBACK');
      if (err instanceof HttpError) return res.status(err.status).json({ error: err.publicMessage });
      throw err;
    } finally {
      client.release();
    }

    // Уведомляем владельца компании (и submitter, если это другой человек).
    const notify = (userId) => createNotification({
      userId,
      type: 'verification',
      title: 'Компания прошла проверку',
      message: `«${companyContext.name}» подтверждена администратором`,
      link: '/dashboard/company',
    });
    const recipients = new Set([companyContext.user_id, approved.user_id].filter(Boolean));
    for (const userId of recipients) notify(userId).catch(() => {});
  })
);

// POST /api/admin/companies/verification/:companyId/reject
router.post(
  '/companies/verification/:companyId/reject',
  asyncHandler(async (req, res) => {
    const reason = normalizeRejectReason(req.body?.reason);
    if (!reason) return res.status(400).json({ error: 'Укажите причину отказа (до 2000 символов)' });
    const companyId = req.params.companyId;
    if (!isUuid(companyId)) return res.status(400).json({ error: 'Некорректный company_id' });
    const client = await pool.connect();
    let rejected;
    let companyContext = null;
    try {
      await client.query('BEGIN');
      const company = (await client.query(
        'SELECT * FROM companies WHERE id = $1 FOR UPDATE', [companyId]
      )).rows[0];
      if (!company) throw new HttpError(404, 'Компания не найдена');
      companyContext = company;
      const request = (await client.query(
        `SELECT * FROM company_verification_requests
          WHERE company_id = $1 AND status = 'pending' FOR UPDATE`,
        [companyId]
      )).rows[0];
      if (!request) {
        throw new HttpError(404, 'Активная заявка на проверку не найдена');
      }
      rejected = (await client.query(
        `UPDATE company_verification_requests
            SET status = 'rejected', reject_reason = $2,
                reviewed_at = now(), reviewed_by = $3, updated_at = now()
          WHERE id = $1 RETURNING *`,
        [request.id, reason, req.user.id]
      )).rows[0];
      const updatedCompany = (await client.query(
        `UPDATE companies
            SET verification_status = 'rejected', is_verified = false,
                verified_at = NULL, verified_by = NULL, updated_at = now()
          WHERE id = $1 RETURNING *`,
        [companyId]
      )).rows[0];
      await client.query('COMMIT');
      res.json({ request: rejected, company: updatedCompany });
    } catch (err) {
      await client.query('ROLLBACK');
      if (err instanceof HttpError) return res.status(err.status).json({ error: err.publicMessage });
      throw err;
    } finally {
      client.release();
    }

    const recipients = new Set([companyContext.user_id, rejected.user_id].filter(Boolean));
    for (const userId of recipients) {
      createNotification({
        userId,
        type: 'verification',
        title: 'Компания не прошла проверку',
        message: `Причина: ${reason}`,
        link: '/dashboard/company',
      }).catch(() => {});
    }
  })
);

// ===========================================================================
// Поддомены магазинов: модерация заявок на покупку/аренду
// ===========================================================================

const DOMAIN_RENT_DAYS = 30;
const DOMAIN_BUY_DAYS = 36500;

function parseDomainPagination(query = {}) {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(query.limit, 10) || 50));
  return { page, limit, offset: (page - 1) * limit };
}

function domainSearchFilter(query, params) {
  const raw = typeof query.q === 'string' ? query.q
    : typeof query.search === 'string' ? query.search : '';
  const needle = raw.trim().toLowerCase();
  if (!needle) return '';
  params.push(`%${needle}%`);
  const p = `$${params.length}`;
  return ` AND (lower(r.subdomain) LIKE ${p}
     OR lower(COALESCE(c.name, '')) LIKE ${p}
     OR lower(COALESCE(p.email, '')) LIKE ${p})`;
}

// GET /api/admin/domains/pending — очередь заявок (пагинация + поиск).
router.get(
  '/domains/pending',
  asyncHandler(async (req, res) => {
    const { page, limit, offset } = parseDomainPagination(req.query);
    const params = [];
    const search = domainSearchFilter(req.query, params);
    const where = `r.status = 'pending'${search}`;
    const from = `FROM company_domain_requests r
                  JOIN companies c ON c.id = r.company_id
                  LEFT JOIN profiles p ON p.id = c.user_id`;
    const total = (await pool.query(
      `SELECT count(*)::int AS n ${from} WHERE ${where}`, params
    )).rows[0].n;
    const { rows } = await pool.query(
      `SELECT r.id, r.company_id, r.user_id, r.subdomain, r.mode, r.status,
              r.order_id, r.expires_at, r.submitted_at, r.reject_reason,
              c.name AS company_name, c.slug AS company_slug, c.status AS company_status,
              p.name AS owner_name, p.email AS owner_email,
              o.price AS order_price, ps.name AS service_name
         ${from}
         LEFT JOIN company_service_orders o ON o.id = r.order_id
         LEFT JOIN paid_services ps ON ps.id = o.service_id
        WHERE ${where}
        ORDER BY r.submitted_at ASC, r.id ASC
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    );
    res.json({ requests: rows, total, page, limit, pages: Math.ceil(total / limit) });
  })
);

// GET /api/admin/domains/history — решение по заявкам (approved/rejected).
router.get(
  '/domains/history',
  asyncHandler(async (req, res) => {
    const { page, limit, offset } = parseDomainPagination(req.query);
    const params = [];
    const where = ["r.status IN ('approved','rejected')"];
    if (['approved', 'rejected'].includes(req.query.status)) {
      params.push(req.query.status);
      where.push(`r.status = $${params.length}`);
    }
    if (req.query.company_id) {
      if (!isUuid(String(req.query.company_id))) return res.status(400).json({ error: 'Некорректный company_id' });
      params.push(String(req.query.company_id));
      where.push(`r.company_id = $${params.length}`);
    }
    const search = domainSearchFilter(req.query, params);
    if (search) where.push(search.replace(/^\s*AND\s*/i, ''));
    const clause = where.join(' AND ');
    const from = `FROM company_domain_requests r
                  JOIN companies c ON c.id = r.company_id
                  LEFT JOIN profiles p ON p.id = c.user_id`;
    const total = (await pool.query(
      `SELECT count(*)::int AS n ${from} WHERE ${clause}`, params
    )).rows[0].n;
    const { rows } = await pool.query(
      `SELECT r.*, c.name AS company_name, c.slug AS company_slug,
              p.name AS owner_name, p.email AS owner_email,
              rev.name AS reviewed_by_name,
              o.price AS order_price
         ${from}
         LEFT JOIN profiles rev ON rev.id = r.reviewed_by
         LEFT JOIN company_service_orders o ON o.id = r.order_id
        WHERE ${clause}
        ORDER BY COALESCE(r.reviewed_at, r.submitted_at) DESC, r.id DESC
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    );
    res.json({ requests: rows, total, page, limit, pages: Math.ceil(total / limit) });
  })
);

// GET /api/admin/domains/:id — детали заявки, компании, заказа и домена.
router.get(
  '/domains/:id',
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Некорректный id заявки' });
    const { rows } = await pool.query(
      `SELECT r.*, c.name AS company_name, c.slug AS company_slug,
              c.status AS company_status, c.is_active AS company_is_active,
              p.name AS owner_name, p.email AS owner_email,
              o.price AS order_price, o.status AS order_status,
              ps.name AS service_name, rev.name AS reviewed_by_name,
              (SELECT d.subdomain FROM company_domains d
                WHERE d.company_id = r.company_id AND d.status = 'active'
                ORDER BY d.created_at DESC LIMIT 1) AS active_subdomain
         FROM company_domain_requests r
         JOIN companies c ON c.id = r.company_id
         LEFT JOIN profiles p ON p.id = c.user_id
         LEFT JOIN company_service_orders o ON o.id = r.order_id
         LEFT JOIN paid_services ps ON ps.id = o.service_id
         LEFT JOIN profiles rev ON rev.id = r.reviewed_by
        WHERE r.id = $1`,
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Заявка не найдена' });
    const request = rows[0];
    res.json({
      request,
      company: {
        id: request.company_id,
        name: request.company_name,
        slug: request.company_slug,
        status: request.company_status,
        is_active: request.company_is_active,
        owner_name: request.owner_name,
        owner_email: request.owner_email,
      },
      order: request.order_id ? {
        id: request.order_id,
        status: request.order_status,
        price: request.order_price,
        service_name: request.service_name,
      } : null,
      domain: request.active_subdomain ? { subdomain: request.active_subdomain } : null,
    });
  })
);

// POST /api/admin/domains/:id/approve — подключить адрес и активировать заказ.
router.post(
  '/domains/:id/approve',
  asyncHandler(async (req, res) => {
    // Если услуга отключена в админке — новые адреса не подключаем.
    if (!(await isShopDomainsEnabled())) {
      throw new HttpError(409, 'Услуга поддоменов отключена в настройках');
    }
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Некорректный id заявки' });
    const client = await pool.connect();
    let context = null;
    let approved = null;
    let domainExpiresAt = null;
    try {
      await client.query('BEGIN');
      const found = (await client.query(
        `SELECT r.*, c.name AS company_name, c.user_id AS company_owner_id
           FROM company_domain_requests r
           JOIN companies c ON c.id = r.company_id
          WHERE r.id = $1 FOR UPDATE OF r`,
        [req.params.id]
      )).rows[0];
      if (!found) throw new HttpError(404, 'Заявка не найдена');
      if (found.status !== 'pending') throw new HttpError(409, 'Заявка уже обработана');
      context = found;

      // Сериализуем одобрения одного и того же адреса. Уникальные partial
      // индексы 105 добивают гонку на уровне БД.
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`domain:${found.subdomain}`]);
      const conflict = (await client.query(
        `SELECT EXISTS (SELECT 1 FROM company_domains
                         WHERE lower(subdomain) = $1 AND status = 'active'
                           AND company_id <> $2)
            OR EXISTS (SELECT 1 FROM company_domain_requests
                        WHERE lower(subdomain) = $1
                          AND status IN ('pending', 'approved')
                          AND released_at IS NULL AND id <> $2) AS taken`,
        [found.subdomain, found.id]
      )).rows[0].taken;
      if (conflict) throw new HttpError(409, 'Этот адрес уже занят');

      const days = found.mode === 'buy' ? DOMAIN_BUY_DAYS : DOMAIN_RENT_DAYS;
      domainExpiresAt = found.mode === 'buy' ? null : new Date(Date.now() + days * 86400000);
      const orderExpiresAt = found.mode === 'buy'
        ? new Date(Date.now() + DOMAIN_BUY_DAYS * 86400000)
        : domainExpiresAt;

      approved = (await client.query(
        `UPDATE company_domain_requests
            SET status = 'approved', expires_at = $2,
                reviewed_at = now(), reviewed_by = $3, updated_at = now()
          WHERE id = $1 RETURNING *`,
        [found.id, domainExpiresAt, req.user.id]
      )).rows[0];

      if (found.order_id) {
        await client.query(
          `UPDATE company_service_orders
              SET status = 'active', expires_at = $2, updated_at = now()
            WHERE id = $1`,
          [found.order_id, orderExpiresAt]
        );
      }

      // Старые одобренные заявки компании не должны блокировать новый адрес
      // (уникальный индекс по компании в 105 учитывает released_at).
      await client.query(
        `UPDATE company_domain_requests
            SET released_at = now(), updated_at = now()
          WHERE company_id = $1 AND status = 'approved'
            AND released_at IS NULL AND id <> $2`,
        [found.company_id, found.id]
      );

      const activeDomain = (await client.query(
        `SELECT * FROM company_domains
          WHERE company_id = $1 AND status = 'active' FOR UPDATE`,
        [found.company_id]
      )).rows[0];
      if (activeDomain && activeDomain.subdomain.toLowerCase() === found.subdomain) {
        // Тот же адрес: продлеваем аренду от текущей даты (покупка — навсегда).
        const nextExpiry = domainExpiresAt === null ? null : new Date(
          Math.max(Date.now(), activeDomain.expires_at ? activeDomain.expires_at.getTime() : 0)
          + days * 86400000
        );
        await client.query(
          `UPDATE company_domains SET mode = $2, expires_at = $3, updated_at = now()
            WHERE id = $1`,
          [activeDomain.id, found.mode, nextExpiry]
        );
      } else {
        if (activeDomain) {
          await client.query(
            `UPDATE company_domains SET status = 'released', updated_at = now()
              WHERE id = $1`,
            [activeDomain.id]
          );
        }
        await client.query(
          `INSERT INTO company_domains (company_id, subdomain, mode, status, expires_at)
           VALUES ($1, $2, $3, 'active', $4)`,
          [found.company_id, found.subdomain, found.mode, domainExpiresAt]
        );
      }

      await client.query('COMMIT');
      // После коммита: выпускаем/расширяем сертификат для нового поддомена
      // и перезагружаем nginx. Ошибка SSL не откатывает одобрение — таймер
      // okiok-shop-domains-sync.timer повторит попытку автоматически.
      let tls;
      try {
        tls = await syncShopDomainsTls();
      } catch (tlsErr) {
        tls = { ok: false, error: tlsErr?.message || 'Не удалось обновить SSL-сертификат' };
      }
      res.json({
        request: approved,
        domain: {
          subdomain: found.subdomain,
          mode: found.mode,
          status: 'active',
          expires_at: domainExpiresAt,
        },
        tls,
      });
    } catch (err) {
      if (err?.code === '23505') {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Этот адрес уже занят' });
      }
      if (err instanceof HttpError) {
        await client.query('ROLLBACK');
        return res.status(err.status).json({ error: err.publicMessage });
      }
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    const recipients = new Set([context.user_id, context.company_owner_id].filter(Boolean));
    for (const userId of recipients) {
      createNotification({
        userId,
        type: 'domain',
        title: 'Адрес магазина одобрен',
        message: `Адрес магазина одобрен: https://${context.subdomain}.okiok.ru`
          + (domainExpiresAt ? ` (до ${domainExpiresAt.toLocaleDateString('ru-RU')})` : ' (навсегда)'),
        link: '/dashboard/company',
      }).catch(() => {});
    }
  })
);

// POST /api/admin/domains/:id/reject — причина обязательна, деньги возвращаются.
router.post(
  '/domains/:id/reject',
  asyncHandler(async (req, res) => {
    const reason = normalizeRejectReason(req.body?.reason);
    if (!reason) return res.status(400).json({ error: 'Укажите причину отказа (до 2000 символов)' });
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Некорректный id заявки' });

    const client = await pool.connect();
    let context = null;
    let rejected = null;
    let refunded = 0;
    try {
      await client.query('BEGIN');
      const found = (await client.query(
        `SELECT r.*, c.name AS company_name, c.user_id AS company_owner_id,
                o.price AS order_price, o.status AS order_status
           FROM company_domain_requests r
           JOIN companies c ON c.id = r.company_id
           LEFT JOIN company_service_orders o ON o.id = r.order_id
          WHERE r.id = $1 FOR UPDATE OF r`,
        [req.params.id]
      )).rows[0];
      if (!found) throw new HttpError(404, 'Заявка не найдена');
      if (found.status !== 'pending') throw new HttpError(409, 'Заявка уже обработана');
      context = found;

      rejected = (await client.query(
        `UPDATE company_domain_requests
            SET status = 'rejected', reject_reason = $2,
                reviewed_at = now(), reviewed_by = $3, updated_at = now()
          WHERE id = $1 RETURNING *`,
        [found.id, reason, req.user.id]
      )).rows[0];

      if (found.order_id) {
        await client.query(
          `UPDATE company_service_orders
              SET status = 'cancelled', updated_at = now()
            WHERE id = $1`,
          [found.order_id]
        );

        // Возврат строго один на заказ: уникальный индекс по reference (105/088)
        // + ON CONFLICT DO NOTHING. Баланс пополняется только если вставка
        // ledger-записи действительно создана.
        const amount = Number(found.order_price) || 0;
        const recipient = found.user_id || found.company_owner_id;
        if (amount > 0 && recipient) {
          const reference = `domain_refund:${found.order_id}`;
          const refund = await client.query(
            `INSERT INTO order_transactions
               (order_id, type, amount, to_user_id, status, reference, comment)
             VALUES (NULL, 'refund', $1, $2, 'completed', $3, $4)
             ON CONFLICT (reference) WHERE type = 'refund' AND reference <> '' DO NOTHING
             RETURNING id`,
            [amount, recipient, reference, `Возврат за адрес магазина: ${found.subdomain}.okiok.ru`]
          );
          if (refund.rowCount > 0) {
            await client.query('SELECT 1 FROM profiles WHERE id = $1 FOR UPDATE', [recipient]);
            await client.query(
              'UPDATE profiles SET balance = balance + $1 WHERE id = $2',
              [amount, recipient]
            );
            refunded = amount;
          }
        }
      }

      await client.query('COMMIT');
      res.json({
        request: rejected,
        refunded,
        order: found.order_id ? { id: found.order_id, status: 'cancelled' } : null,
      });
    } catch (err) {
      if (err instanceof HttpError) {
        await client.query('ROLLBACK');
        return res.status(err.status).json({ error: err.publicMessage });
      }
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    const recipients = new Set([context.user_id, context.company_owner_id].filter(Boolean));
    for (const userId of recipients) {
      createNotification({
        userId,
        type: 'domain',
        title: 'Заявка на адрес магазина отклонена',
        message: `Адрес ${context.subdomain}.okiok.ru не подключён. Причина: ${reason}. Деньги возвращены на баланс.`,
        link: '/dashboard/company',
      }).catch(() => {});
    }
  })
);

// PATCH /api/admin/companies/:id — update moderation fields (status, is_active, inn)
router.patch(
  '/companies/:id',
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Некорректный id' });
    const allowed = ['is_active', 'status', 'inn', 'name', 'description', 'phone', 'email', 'website', 'address', 'is_recommended'];
    const updates = [];
    const values = [];
    let idx = 1;
    if (req.body?.is_verified !== undefined) {
      return res.status(400).json({ error: 'is_verified меняется только через верификационный поток' });
    }
    for (const key of allowed) {
      if (req.body[key] !== undefined) {
        let val = req.body[key];
        if (['name','inn','phone','email','website','address'].includes(key)) val = val == null ? null : String(val).slice(0, 255);
        if (key === 'description') val = val == null ? null : String(val).slice(0, 4000);
        if (key === 'is_active' || key === 'is_recommended') {
          if (typeof val !== 'boolean') return res.status(400).json({ error: `Некорректный ${key}` });
        }
        if (key === 'status') {
          const st = String(val);
          if (!['active', 'pending', 'rejected'].includes(st)) return res.status(400).json({ error: 'Некорректный статус компании' });
          val = st;
        }
        updates.push(`${key} = $${idx}`);
        values.push(val);
        idx++;
      }
    }
    if (updates.length === 0) return res.status(400).json({ error: 'Нет данных для обновления' });
    if (req.body.status !== undefined) {
      const st = String(req.body.status);
      if (st === 'active') { updates.push('is_active = true'); updates.push(`status = 'active'`); }
      else if (st === 'pending') { updates.push(`status = 'pending'`); }
      else { updates.push('is_active = false'); updates.push(`status = 'rejected'`); }
    }
    values.push(req.params.id);
    const { rows } = await pool.query(
      `UPDATE companies SET ${updates.join(', ')}, updated_at = now() WHERE id = $${idx} RETURNING *`,
      values
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Компания не найдена' });
    console.warn('[admin-audit] company updated', { adminId: req.user?.id, companyId: req.params.id, keys: Object.keys(req.body || {}) });
    res.json({ company: rows[0] });
  })
);

// DELETE /api/admin/companies/:id
router.delete(
  '/companies/:id',
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Некорректный id' });
    const { rowCount } = await pool.query('DELETE FROM companies WHERE id = $1', [req.params.id]);
    if (rowCount === 0) return res.status(404).json({ error: 'Компания не найдена' });
    res.json({ message: 'Компания удалена' });
  })
);

// =========================================================
// REGIONS & CITIES (admin management)
// Region is the top-level geography unit (like a state/oblast),
// cities belong to a region.
// =========================================================

// GET /api/admin/regions — list all regions with their cities
router.get(
  '/regions',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT r.id, r.name, r.slug, r.sort_order, r.is_active,
              COALESCE(
                json_agg(json_build_object(
                  'id', c.id,
                  'name', c.name,
                  'slug', c.slug,
                  'is_active', c.is_active
                ) ORDER BY c.name) FILTER (WHERE c.id IS NOT NULL),
                '[]'::json
              ) AS cities
       FROM regions r
       LEFT JOIN cities c ON c.region_id = r.id
       GROUP BY r.id
       ORDER BY r.sort_order, r.name`
    );
    res.json({ regions: rows });
  })
);

// POST /api/admin/regions — create region
router.post(
  '/regions',
  asyncHandler(async (req, res) => {
    const { name } = req.body || {};
    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Название региона обязательно' });
    }
    const slug = (await import('../utils/slugify.js')).slugify(String(name).trim());
    const { rows } = await pool.query(
      `INSERT INTO regions (name, slug) VALUES ($1, $2) RETURNING *`,
      [String(name).trim(), slug]
    );
    res.status(201).json({ region: rows[0] });
  })
);

// PATCH /api/admin/regions/:id
router.patch(
  '/regions/:id',
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Некорректный id' });
    const current = await pool.query('SELECT * FROM regions WHERE id = $1', [req.params.id]);
    if (current.rowCount === 0) return res.status(404).json({ error: 'Регион не найден' });
    const row = current.rows[0];
    const name = req.body?.name ?? row.name;
    const is_active = req.body?.is_active ?? row.is_active;
    const sort_order = req.body?.sort_order ?? row.sort_order;
    const slug = name !== row.name
      ? (await import('../utils/slugify.js')).slugify(String(name).trim())
      : row.slug;
    const { rows } = await pool.query(
      `UPDATE regions SET name = $1, slug = $2, is_active = $3, sort_order = $4
       WHERE id = $5 RETURNING *`,
      [name, slug, is_active, sort_order, req.params.id]
    );
    res.json({ region: rows[0] });
  })
);

// DELETE /api/admin/regions/:id (cascades to its cities)
router.delete(
  '/regions/:id',
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Некорректный id' });
    const { rowCount } = await pool.query('DELETE FROM regions WHERE id = $1', [req.params.id]);
    if (rowCount === 0) return res.status(404).json({ error: 'Регион не найден' });
    res.json({ message: 'Регион удалён' });
  })
);

// POST /api/admin/cities — create city inside a region
router.post(
  '/cities',
  asyncHandler(async (req, res) => {
    const { region_id, name } = req.body || {};
    if (!region_id || !String(name || '').trim()) {
      return res.status(400).json({ error: 'region_id и name обязательны' });
    }
    const slug = (await import('../utils/slugify.js')).slugify(String(name).trim());
    try {
      const { rows } = await pool.query(
        `INSERT INTO cities (region_id, name, slug) VALUES ($1, $2, $3) RETURNING *`,
        [region_id, String(name).trim(), slug]
      );
      res.status(201).json({ city: rows[0] });
    } catch (err) {
      if (err.code === '23505') {
        return res.status(409).json({ error: 'Город с таким именем уже существует в регионе' });
      }
      throw err;
    }
  })
);

// PATCH /api/admin/cities/:id
router.patch(
  '/cities/:id',
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Некорректный id' });
    const current = await pool.query('SELECT * FROM cities WHERE id = $1', [req.params.id]);
    if (current.rowCount === 0) return res.status(404).json({ error: 'Город не найден' });
    const row = current.rows[0];
    const name = req.body?.name ?? row.name;
    const region_id = req.body?.region_id ?? row.region_id;
    const is_active = req.body?.is_active ?? row.is_active;
    const slug = name !== row.name
      ? (await import('../utils/slugify.js')).slugify(String(name).trim())
      : row.slug;
    const { rows } = await pool.query(
      `UPDATE cities SET name = $1, slug = $2, region_id = $3, is_active = $4
       WHERE id = $5 RETURNING *`,
      [name, slug, region_id, is_active, req.params.id]
    );
    res.json({ city: rows[0] });
  })
);

// DELETE /api/admin/cities/:id
router.delete(
  '/cities/:id',
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Некорректный id' });
    const { rowCount } = await pool.query('DELETE FROM cities WHERE id = $1', [req.params.id]);
    if (rowCount === 0) return res.status(404).json({ error: 'Город не найден' });
    res.json({ message: 'Город удалён' });
  })
);

// =========================================================
// PAYMENT PROVIDERS — admin CRUD (ONLY the 5 allowed systems)
// =========================================================

function redactProviderConfig(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return config ?? {};
  const secretKey = /(secret|password|pass|token|key|private|sign|credential|api|merchant|wallet|shopid|shop_id)/i;
  const out = {};
  for (const [k, v] of Object.entries(config)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) out[k] = redactProviderConfig(v);
    else if (typeof v === 'string' && v && secretKey.test(k)) out[k] = v.length > 8 ? `${'*'.repeat(Math.min(12, v.length - 4))}${v.slice(-4)}` : '****';
    else out[k] = v;
  }
  return out;
}
function redactProviderRow(row) {
  return row ? { ...row, config: redactProviderConfig(row.config) } : row;
}

// GET /api/admin/payment-providers — full list (config redacted)
router.get(
  '/payment-providers',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT * FROM payment_providers ORDER BY name ASC`
    );
    res.json({ providers: rows.map(redactProviderRow) });
  })
);

// POST /api/admin/payment-providers — create (restricted to allowed codes)
router.post(
  '/payment-providers',
  asyncHandler(async (req, res) => {
    const { code, name, enabled, test_mode, config: rawConfig } = req.body || {};
    if (!code || !ALLOWED_PROVIDER_CODES.has(code)) {
      return res.status(400).json({ error: 'Недопустимый код платёжной системы' });
    }
    let config = rawConfig || {};
    if (typeof config === 'string') {
      try { config = JSON.parse(config); } catch { config = {}; }
    }
    const { rows } = await pool.query(
      `INSERT INTO payment_providers (code, name, enabled, test_mode, config)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [code, name || code, !!enabled, test_mode === undefined ? true : !!test_mode, config]
    );
    console.warn('[admin-audit] payment provider created', { adminId: req.user?.id, providerId: rows[0]?.id, code });
    res.status(201).json({ provider: redactProviderRow(rows[0]) });
  })
);

// PATCH /api/admin/payment-providers/:id — update (name, enabled, test_mode, config)
router.patch(
  '/payment-providers/:id',
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Некорректный id' });
    const current = await pool.query('SELECT * FROM payment_providers WHERE id = $1', [req.params.id]);
    if (current.rowCount === 0) return res.status(404).json({ error: 'Провайдер не найден' });
    const row = current.rows[0];
    if (!ALLOWED_PROVIDER_CODES.has(row.code)) {
      return res.status(400).json({ error: 'Недопустимая платёжная система' });
    }
    const name = typeof req.body?.name === 'string' ? req.body.name.slice(0, 120) : row.name;
    const enabled = req.body?.enabled ?? row.enabled;
    const test_mode = req.body?.test_mode ?? row.test_mode;
    let config = req.body?.config ?? row.config;
    // Parse string config to JSON if needed (raw JSON textarea from frontend)
    if (typeof config === 'string') {
      try { config = JSON.parse(config); } catch { return res.status(400).json({ error: 'Некорректный JSON config' }); }
    }
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      return res.status(400).json({ error: 'config должен быть объектом' });
    }
    const { rows } = await pool.query(
      `UPDATE payment_providers SET name=$1, enabled=$2, test_mode=$3, config=$4, updated_at=now()
       WHERE id=$5 RETURNING *`,
      [name, !!enabled, !!test_mode, config, req.params.id]
    );
    console.warn('[admin-audit] payment provider updated', { adminId: req.user?.id, providerId: req.params.id, code: row.code });
    res.json({ provider: redactProviderRow(rows[0]) });
  })
);

// DELETE /api/admin/payment-providers/:id — disable/remove a provider
router.delete(
  '/payment-providers/:id',
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Некорректный id' });
    const current = await pool.query('SELECT * FROM payment_providers WHERE id = $1', [req.params.id]);
    if (current.rowCount === 0) return res.status(404).json({ error: 'Провайдер не найден' });
    if (!ALLOWED_PROVIDER_CODES.has(current.rows[0].code)) {
      return res.status(400).json({ error: 'Недопустимая платёжная система' });
    }
    await pool.query('DELETE FROM payment_providers WHERE id = $1', [req.params.id]);
    console.warn('[admin-audit] payment provider deleted', { adminId: req.user?.id, providerId: req.params.id, code: current.rows[0].code });
    res.json({ message: 'Провайдер удалён' });
  })
);

// =========================================================
// ЗАКАЗЫ / АРБИТРАЖ / АУКЦИОНЫ (admin)
// Удалены вместе с подсистемами безопасных сделок и аукционов.
// Баланс обслуживает только платные услуги (продвижение).
// Таблицы orders/auctions/disputes в БД сохранены — данные не уничтожаются.
// =========================================================

// =========================================================
// MANUAL BALANCE TRANSFERS (arbitrage / support)
// =========================================================

// POST /api/admin/payments/manual — top up / withdraw a user's balance manually
router.post(
  '/payments/manual',
  asyncHandler(async (req, res) => {
    const { user_id, amount, direction, comment } = req.body || {};
    if (!user_id || !amount || !['topup', 'withdrawal'].includes(direction)) {
      return res.status(400).json({ error: 'user_id, amount и direction (topup|withdrawal) обязательны' });
    }
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) return res.status(400).json({ error: 'Некорректная сумма' });
    const result = await adjustBalance(
      user_id, amt, direction, `manual:${req.user.id}`,
      comment || (direction === 'topup' ? 'Ручное пополнение администратором' : 'Списание администратором')
    );
    await logStaffAction({
      actor: req.user,
      action: 'balance.manual',
      entityType: 'user',
      entityId: user_id,
      details: { amount: amt, direction, comment: comment || null },
      ip: clientIp(req),
    });
    await createNotification({
      userId: user_id,
      type: 'payment',
      title: direction === 'topup'
        ? 'Баланс пополнен администратором'
        : 'Списание с баланса администратором',
      message: `${direction === 'topup' ? '+' : '−'}${amt} ₽${comment ? `. ${comment}` : ''}`,
      link: '/wallet',
    }).catch((err) => console.error('[admin] balance notify:', err.message));
    res.json({ balance: result });
  })
);

// GET /api/admin/payments — list all payment transactions (with user + provider)
router.get(
  '/payments',
  asyncHandler(async (req, res) => {
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
    const { rows } = await pool.query(
      `SELECT pt.*, pp.name AS provider_name, pp.code AS provider_code, p.name AS user_name
       FROM payment_transactions pt
       LEFT JOIN payment_providers pp ON pp.id = pt.provider_id
       LEFT JOIN profiles p ON p.id = pt.user_id
       ORDER BY pt.created_at DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset]
    );
    res.json({ transactions: rows });
  })
);

// ============================================================
// Отзывы (Этап 2)
// ============================================================

// GET /api/admin/reviews — список отзывов (фильтры по типу, статусу).
router.get(
  '/reviews',
  asyncHandler(async (req, res) => {
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
    const status = req.query.status;
    const type = req.query.type; // user | company | listing

    let where = 'WHERE 1=1';
    const params = [];
    if (status) {
      params.push(status);
      where += ` AND r.status = $${params.length}`;
    }
    if (type === 'user') where += ` AND r.target_user_id IS NOT NULL`;
    else if (type === 'company') where += ` AND r.company_id IS NOT NULL`;
    else if (type === 'listing') where += ` AND r.listing_id IS NOT NULL`;

    params.push(limit, offset);
    const { rows } = await pool.query(
      `SELECT r.*, p.name AS reviewer_name,
              c.name AS company_name, l.title AS listing_title
       FROM reviews r
       LEFT JOIN profiles p ON p.id = r.reviewer_id
       LEFT JOIN companies c ON c.id = r.company_id
       LEFT JOIN listings l ON l.id = r.listing_id
       ${where}
       ORDER BY r.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    res.json({ reviews: rows });
  })
);

// ---------------------------------------------------------------------------
// Жалобы на любой контент (пользователи/объявления/сторие/отзывы/магазины/...).
// Админ может просматривать очередь и применять те же действия модерации, что
// и оператор, через общую функцию resolveComplaintAction.
// ---------------------------------------------------------------------------
router.get(
  '/complaints',
  asyncHandler(async (req, res) => {
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 100));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
    const status = req.query.status;
    const params = [];
    let where = '';
    if (status && status !== 'all') {
      params.push(status);
      where = `WHERE c.status = $1`;
    }
    params.push(limit, offset);
    const pIdx = params.length - 1;
    const oIdx = params.length;
    const { rows } = await pool.query(
      `SELECT c.*,
              p.name AS reporter_name, p.email AS reporter_email,
              t.email AS target_email,
              CASE c.target_type
                WHEN 'user' THEN t.name
                WHEN 'listing' THEN l.title
                WHEN 'store' THEN comp.name
                WHEN 'message' THEN LEFT(m.body, 120)
                WHEN 'story' THEN COALESCE(NULLIF(cs.caption, ''), NULLIF(us.caption, ''), 'Сторис')
                WHEN 'review' THEN COALESCE(NULLIF(r.title, ''), NULLIF(LEFT(r.comment, 120), ''), 'Отзыв')
                WHEN 'story_reply' THEN COALESCE(NULLIF(LEFT(sr.message, 120), ''), 'Комментарий')
                WHEN 'auction' THEN al.title
                WHEN 'conversation' THEN conv.subject
                ELSE t.name
              END AS target_name,
              l.title AS target_listing_title,
              LEFT(r.comment, 200) AS target_review_text,
              LEFT(sr.message, 200) AS target_reply_text,
              sra.name AS target_reply_author
       FROM complaints c
       LEFT JOIN profiles p ON p.id = c.reporter_id
       LEFT JOIN profiles t ON t.id = c.target_user_id
       LEFT JOIN listings l ON l.id = COALESCE(c.target_listing_id, c.listing_id)
       LEFT JOIN companies comp ON comp.id = c.store_id
       LEFT JOIN messages m ON m.id = c.message_id
       LEFT JOIN company_stories cs ON cs.id = c.story_id
       LEFT JOIN user_stories us ON us.id = c.story_id
       LEFT JOIN reviews r ON r.id = c.review_id
       LEFT JOIN story_replies sr ON sr.id = c.story_reply_id
       LEFT JOIN profiles sra ON sra.id = sr.user_id
       LEFT JOIN auctions a ON a.id = c.auction_id
       LEFT JOIN listings al ON al.id = a.ad_id
       LEFT JOIN conversations conv ON conv.id = c.conversation_id
       ${where}
       ORDER BY c.created_at DESC
       LIMIT $${pIdx} OFFSET $${oIdx}`,
      params
    );
    res.json({ complaints: rows });
  })
);

router.post(
  '/complaints/:id/resolve',
  asyncHandler(async (req, res) => {
    const { action, moderator_comment } = req.body || {};
    res.json(await resolveComplaintAction({
      complaintId: req.params.id,
      action,
      moderatorComment: moderator_comment,
      user: req.user,
    }));
  })
);

// GET /api/admin/review-complaints — жалобы на отзывы.
router.get(
  '/review-complaints',
  asyncHandler(async (req, res) => {
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
    const status = req.query.status;
    const params = [];
    let where = 'WHERE 1=1';
    if (status) {
      params.push(status);
      where += ` AND rc.status = $${params.length}`;
    }
    params.push(limit, offset);
    const { rows } = await pool.query(
      `SELECT rc.*, r.rating, r.comment AS review_comment, r.status AS review_status,
              r.target_user_id, r.company_id, r.listing_id,
              p.name AS reporter_name
       FROM review_complaints rc
       LEFT JOIN reviews r ON r.id = rc.review_id
       LEFT JOIN profiles p ON p.id = rc.reporter_id
       ${where}
       ORDER BY rc.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    res.json({ complaints: rows });
  })
);

// POST /api/admin/review-complaints/:id/resolve — решение по жалобе.
router.post(
  '/review-complaints/:id/resolve',
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Некорректный id' });
    const { decision, moderation_reason } = req.body || {};
    // decision: keep | hide | delete
    if (!['keep', 'hide', 'delete'].includes(String(decision))) {
      return res.status(400).json({ error: 'decision должен быть keep|hide|delete' });
    }
    const reason = String(moderation_reason || '').trim().slice(0, 1000);
    if ((decision === 'hide' || decision === 'delete') && !reason) {
      return res.status(400).json({ error: 'Укажите причину модерации' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `SELECT rc.*, r.status AS review_status
           FROM review_complaints rc
           JOIN reviews r ON r.id = rc.review_id
          WHERE rc.id = $1
          FOR UPDATE OF rc, r`,
        [req.params.id]
      );
      const complaint = rows[0];
      if (!complaint) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Жалоба не найдена' });
      }
      if (['dismissed', 'hidden', 'deleted', 'resolved', 'resolved_hidden', 'resolved_dismissed'].includes(String(complaint.status))) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Жалоба уже обработана', status: complaint.status });
      }

      let complaintStatus;
      let reviewStatus;
      if (decision === 'keep') { complaintStatus = 'dismissed'; reviewStatus = 'visible'; }
      else if (decision === 'hide') { complaintStatus = 'hidden'; reviewStatus = 'hidden'; }
      else { complaintStatus = 'deleted'; reviewStatus = 'deleted'; }

      await client.query(
        `UPDATE review_complaints SET
           status = $2, resolved_at = now(), resolved_by = $3, moderation_reason = $4, updated_at = now()
         WHERE id = $1`,
        [req.params.id, complaintStatus, req.user.id, reason || null]
      );
      await client.query(
        `UPDATE reviews SET
           status = $2, moderated_at = now(), moderated_by = $3, moderation_reason = $4
         WHERE id = $1`,
        [complaint.review_id, reviewStatus, req.user.id, reason || '']
      );
      await client.query('COMMIT');
      console.warn('[admin-audit] review complaint resolved', { adminId: req.user?.id, complaintId: req.params.id, decision, complaintStatus });
      res.json({ ok: true, complaint_status: complaintStatus, review_status: reviewStatus });
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  })
);

// =================== Listing Limits (admin) ===================

// GET /api/admin/listing-limits — все лимиты
router.get(
  '/listing-limits',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT ll.*, c.name as category_name, c.slug as category_slug
       FROM listing_limits ll
       JOIN categories c ON c.id = ll.category_id
       ORDER BY c.name, ll.target`
    );
    res.json({ limits: rows });
  })
);

// PUT /api/admin/listing-limits — обновить/создать лимит
// body: { category_id, target, free_count, price_per_extra, is_active? }
router.put(
  '/listing-limits',
  asyncHandler(async (req, res) => {
    const { category_id, target, free_count, price_per_extra, is_active } = req.body || {};
    if (!category_id || !target) return res.status(400).json({ error: 'category_id и target обязательны' });
    if (!isUuid(String(category_id))) return res.status(400).json({ error: 'Некорректный category_id' });
    if (!['individual', 'company'].includes(target)) return res.status(400).json({ error: 'target: individual или company' });
    const free = Number(free_count ?? 0);
    const price = Number(price_per_extra ?? 0);
    if (!Number.isInteger(free) || free < 0 || free > 100000) return res.status(400).json({ error: 'Некорректный free_count' });
    if (!Number.isFinite(price) || price < 0 || price > 100000000) return res.status(400).json({ error: 'Некорректный price_per_extra' });
    if (is_active !== undefined && typeof is_active !== 'boolean') return res.status(400).json({ error: 'Некорректный is_active' });

    const { rows } = await pool.query(
      `INSERT INTO listing_limits (category_id, target, free_count, price_per_extra, is_active, updated_at)
       VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT (category_id, target)
       DO UPDATE SET free_count = $3, price_per_extra = $4, is_active = $5, updated_at = now()
       RETURNING *`,
      [category_id, target, free, price, is_active ?? true]
    );
    console.warn('[admin-audit] listing limit upsert', { adminId: req.user?.id, category_id, target });
    res.json({ limit: rows[0] });
  })
);

// DELETE /api/admin/listing-limits/:id — удалить лимит
router.delete(
  '/listing-limits/:id',
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Некорректный id' });
    const del = await pool.query('DELETE FROM listing_limits WHERE id = $1 RETURNING id', [req.params.id]);
    if (del.rowCount === 0) return res.status(404).json({ error: 'Лимит не найден' });
    console.warn('[admin-audit] listing limit deleted', { adminId: req.user?.id, id: req.params.id });
    res.json({ ok: true });
  })
);

// =================== Listing Costs per Category (admin) ===================

// GET /api/admin/listing-costs — все цены по категориям
router.get(
  '/listing-costs',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT ll.*, c.name as category_name, c.slug as category_slug
       FROM listing_limits ll
       JOIN categories c ON c.id = ll.category_id
       ORDER BY c.name, ll.target`
    );
    res.json({ costs: rows });
  })
);

// ---------------------------------------------------------------------------
// Quick Messages (canned responses) — admin CRUD
// ---------------------------------------------------------------------------

router.get(
  '/quick-messages',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, title, text, sort_order, is_active, created_at, updated_at FROM quick_messages ORDER BY sort_order, title`
    );
    res.json({ quickMessages: rows });
  })
);

router.post(
  '/quick-messages',
  asyncHandler(async (req, res) => {
    const { title, text, sort_order } = req.body || {};
    if (!title || !text) return res.status(400).json({ error: 'title и text обязательны' });
    const { rows } = await pool.query(
      `INSERT INTO quick_messages (title, text, sort_order) VALUES ($1, $2, $3) RETURNING *`,
      [title, text, sort_order || 0]
    );
    res.json({ quickMessage: rows[0] });
  })
);

router.patch(
  '/quick-messages/:id',
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Некорректный id' });
    const { title, text, sort_order, is_active } = req.body || {};
    const sets = [];
    const vals = [];
    let idx = 1;
    if (title !== undefined) { sets.push(`title = $${idx++}`); vals.push(title); }
    if (text !== undefined) { sets.push(`text = $${idx++}`); vals.push(text); }
    if (sort_order !== undefined) { sets.push(`sort_order = $${idx++}`); vals.push(sort_order); }
    if (is_active !== undefined) { sets.push(`is_active = $${idx++}`); vals.push(is_active); }
    if (sets.length === 0) return res.status(400).json({ error: 'Нет данных для обновления' });
    vals.push(req.params.id);
    const { rows } = await pool.query(
      `UPDATE quick_messages SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${idx} RETURNING *`, vals
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Не найдено' });
    res.json({ quickMessage: rows[0] });
  })
);

router.delete(
  '/quick-messages/:id',
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Некорректный id' });
    await pool.query(`DELETE FROM quick_messages WHERE id = $1`, [req.params.id]);
    res.json({ ok: true });
  })
);

// ===========================================================================
// Promo campaigns CRUD
// ===========================================================================

// GET /api/admin/promos — list all promo campaigns
router.get(
  '/promos',
  asyncHandler(async (req, res) => {
    const active = req.query.active !== undefined ? req.query.active === 'true' : undefined;
    const campaigns = await listCampaigns({ active });
    res.json({ campaigns });
  })
);

// POST /api/admin/promos — create a promo campaign
router.post(
  '/promos',
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    if (!b.name || !b.code || !b.type) {
      return res.status(400).json({ error: 'name, code, type обязательны' });
    }
    const campaign = await createCampaign(b);
    res.status(201).json({ campaign });
  })
);

// PATCH /api/admin/promos/:id — update a promo campaign
router.patch(
  '/promos/:id',
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Некорректный id' });
    const campaign = await updateCampaign(req.params.id, req.body || {});
    if (!campaign) return res.status(404).json({ error: 'Кампания не найдена' });
    res.json({ campaign });
  })
);

// DELETE /api/admin/promos/:id — delete a promo campaign
router.delete(
  '/promos/:id',
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Некорректный id' });
    const existed = await deleteCampaign(req.params.id);
    if (!existed) return res.status(404).json({ error: 'Промокампания не найдена' });
    console.warn('[admin-audit] promo deleted', { adminId: req.user?.id, id: req.params.id });
    res.json({ ok: true });
  })
);

export default router;
