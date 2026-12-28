/**
 * Routes: /api/companies/:id/ai-bot (монтируется из companies.js).
 *
 * Владелец магазина настраивает AI-помощника в чате:
 *   GET   /            — настройки, подписка и статистика;
 *   PATCH /            — сохранить настройки;
 *   POST  /test        — пробный ответ модели по текущим настройкам.
 *
 * Доступ к боту оплачивается услугой co_ai_bot (company_service_orders),
 * поэтому здесь только проверяем активную подписку, а деньги списывает
 * существующий путь /api/paid-services/:id/order.
 */
import express from 'express';
import pool from '../db.js';
import { auth, asyncHandler } from '../auth.js';
import { isUuid } from '../errors.js';
import { gigaEnabled } from '../gigachat.js';
import { botSubscription, defaultBotConfig, generateBotReply, getBotConfig } from '../aiBot.js';

const router = express.Router({ mergeParams: true });
router.use(auth);

const HOUR = 60 * 60 * 1000;
const testBuckets = new Map();
function allowTest(userId, limit = 10) {
  const now = Date.now();
  const stamps = (testBuckets.get(userId) ?? []).filter((t) => now - t < HOUR);
  if (stamps.length >= limit) return false;
  stamps.push(now);
  testBuckets.set(userId, stamps);
  return true;
}

/** Владелец (по companies.user_id или company_members.role='owner') или участник. */
async function companyAccess(companyId, userId) {
  const { rows } = await pool.query(
    `SELECT c.user_id AS company_owner, m.role, m.can_respond_reviews
       FROM companies c
       LEFT JOIN company_members m ON m.company_id = c.id AND m.user_id = $2
      WHERE c.id = $1`,
    [companyId, userId]
  );
  const row = rows[0];
  if (!row) return null;
  const owner = row.company_owner === userId || row.role === 'owner';
  return { owner, member: !!row.role, canView: owner || !!row.role };
}

const serviceQuery = `SELECT id, code, name, description, price, currency, duration_days
                        FROM paid_services
                       WHERE code = 'co_ai_bot' AND is_active = true`;

// GET /api/companies/:id/ai-bot
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const companyId = req.params.id;
    if (!isUuid(companyId)) return res.status(400).json({ error: 'Некорректный id компании' });
    const acc = await companyAccess(companyId, req.user.id);
    if (!acc) return res.status(404).json({ error: 'Компания не найдена' });
    if (!acc.canView) return res.status(403).json({ error: 'Нет доступа к компании' });

    const [sub, bot, service, stats] = await Promise.all([
      botSubscription(companyId),
      getBotConfig(companyId),
      pool.query(serviceQuery),
      pool.query(
        `SELECT count(*)::int AS replies_30d,
                count(DISTINCT m.conversation_id)::int AS conversations_30d
           FROM messages m
           JOIN conversations c ON c.id = m.conversation_id
           JOIN listings l ON l.id = c.listing_id
          WHERE l.company_id = $1 AND m.is_ai = true
            AND m.created_at > now() - interval '30 days'`,
        [companyId]
      ),
    ]);

    res.json({
      service: service.rows[0] ?? null,
      active: !!sub,
      expires_at: sub?.expires_at ?? null,
      bot: bot ?? defaultBotConfig(),
      can_edit: acc.owner,
      stats: stats.rows[0] ?? { replies_30d: 0, conversations_30d: 0 },
    });
  })
);

// PATCH /api/companies/:id/ai-bot — сохранить настройки (только владелец).
router.patch(
  '/',
  asyncHandler(async (req, res) => {
    const companyId = req.params.id;
    if (!isUuid(companyId)) return res.status(400).json({ error: 'Некорректный id компании' });
    const acc = await companyAccess(companyId, req.user.id);
    if (!acc) return res.status(404).json({ error: 'Компания не найдена' });
    if (!acc.owner) return res.status(403).json({ error: 'Настраивать бота может только владелец компании' });

    const current = { ...defaultBotConfig(), ...(await getBotConfig(companyId)) };
    const b = req.body || {};
    const next = {
      enabled: b.enabled !== undefined ? b.enabled === true : !!current.enabled,
      name: String(b.name ?? current.name ?? 'AI-помощник').trim().slice(0, 60) || 'AI-помощник',
      greeting: String(b.greeting ?? current.greeting ?? '').slice(0, 300),
      instructions: String(b.instructions ?? current.instructions ?? '').slice(0, 3000),
      fallback: String(b.fallback ?? current.fallback ?? '').slice(0, 300),
      notify_owner: b.notify_owner !== undefined ? b.notify_owner !== false : current.notify_owner !== false,
    };

    if (next.enabled && !(await botSubscription(companyId))) {
      return res.status(403).json({ error: 'AI-помощник входит в пакеты «Продвинутый» и «Премиум» — подключите пакет в разделе тарифов' });
    }

    const { rows } = await pool.query(
      `INSERT INTO company_ai_bots (company_id, enabled, name, greeting, instructions, fallback, notify_owner)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (company_id) DO UPDATE SET
         enabled = EXCLUDED.enabled,
         name = EXCLUDED.name,
         greeting = EXCLUDED.greeting,
         instructions = EXCLUDED.instructions,
         fallback = EXCLUDED.fallback,
         notify_owner = EXCLUDED.notify_owner,
         updated_at = now()
       RETURNING *`,
      [companyId, next.enabled, next.name, next.greeting, next.instructions, next.fallback, next.notify_owner]
    );
    res.json({ bot: rows[0] });
  })
);

// POST /api/companies/:id/ai-bot/test — пробный ответ модели.
router.post(
  '/test',
  asyncHandler(async (req, res) => {
    const companyId = req.params.id;
    if (!isUuid(companyId)) return res.status(400).json({ error: 'Некорректный id компании' });
    const acc = await companyAccess(companyId, req.user.id);
    if (!acc) return res.status(404).json({ error: 'Компания не найдена' });
    if (!acc.owner) return res.status(403).json({ error: 'Тестировать бота может только владелец компании' });
    if (!gigaEnabled()) return res.status(503).json({ error: 'GigaChat не подключён' });
    if (!(await botSubscription(companyId))) {
      return res.status(403).json({ error: 'Сначала подключите услугу «AI-помощник в чате»' });
    }
    if (!allowTest(req.user.id)) {
      return res.status(429).json({ error: 'Лимит проверок исчерпан, попробуйте через час' });
    }
    const message = String(req.body?.message ?? '').trim().slice(0, 500);
    if (!message) return res.status(400).json({ error: 'Введите сообщение' });

    const company = (await pool.query(
      `SELECT name, description, city, user_id FROM companies WHERE id = $1`,
      [companyId]
    )).rows[0];
    const listing = (await pool.query(
      `SELECT title, price, description FROM listings
        WHERE company_id = $1 AND status IN ('active','boosted')
        ORDER BY created_at DESC LIMIT 1`,
      [companyId]
    )).rows[0] ?? null;

    const bot = { ...defaultBotConfig(), ...(await getBotConfig(companyId)) };
    try {
      const reply = await generateBotReply({
        bot,
        company,
        listing,
        history: [{ sender_id: null, body: message, is_ai: false }],
        isFirst: false,
        sellerId: company.user_id,
      });
      res.json({ reply });
    } catch (err) {
      console.error('[ai-bot] test:', err.message);
      res.status(502).json({ error: 'GigaChat не ответил, попробуйте позже' });
    }
  })
);

export default router;
