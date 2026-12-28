/**
 * Routes: /api/max — MAX messenger integration (бот и авторизация через MAX).
 *
 * Public:
 *   POST /webhook                  — события MAX Bot API (проверка X-Max-Bot-Api-Secret)
 *   POST /auth/init                — создать сессию входа через MAX
 *   GET  /auth/status/:id          — статус сессии (опрос клиентом)
 *   POST /auth/complete           — завершить вход и получить токен OkiOk
 *
 * Auth (user):
 *   POST /auth/link/init         — создать сессию привязки MAX к аккаунту
 *   DELETE /auth/link            — отвязать MAX
 *   GET  /link-status            — статус привязки
 *   POST /link                   — код привязки для старого сценария бота
 *   POST /unlink                 — отвязать (старый сценарий)
 *   GET  /settings               — настройки уведомлений MAX
 *   PUT  /settings               — сохранить настройки
 *
 * Admin:
 *   GET  /admin/bot/status       — статус бота
 *   POST /admin/bot/start        — запустить бота
 *   POST /admin/bot/stop         — остановить бота
 */

import crypto from 'node:crypto';
import express from 'express';
import rateLimit from 'express-rate-limit';
import pool from '../db.js';
import { auth, adminOnly, asyncHandler } from '../auth.js';
import { getMaxBotStatus, startMaxBot, stopMaxBot, createMaxLinkCode, handleMaxMessage } from '../maxBot.js';
import {
  MaxAuthError,
  completeAuthSession,
  confirmByBotStart,
  createAuthSession,
  getAuthSession,
  unlinkMaxAccount,
} from '../maxAuth.js';
import cache, { TTL } from '../cache.js';

const router = express.Router();

// Ограничение попыток для неавторизованных методов входа через MAX.
const maxAuthLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много попыток. Попробуйте через минуту.' },
});
// Клиент опрашивает статус сессии каждые 2 секунды (30 запросов/мин),
// поэтому для чтения статуса нужен отдельный, более широкий лимит.
const maxStatusLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 150,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много запросов. Попробуйте через минуту.' },
});

function platformOf(req) {
  return req.body?.platform === 'android' ? 'android' : 'web';
}

// ============================================================
// PUBLIC
// ============================================================

// Дедупликация событий MAX (повторная доставка webhook).
const seenUpdates = new Set();
const SEEN_LIMIT = 2000;
function isDuplicate(key) {
  if (!key) return false;
  if (seenUpdates.has(key)) return true;
  seenUpdates.add(key);
  if (seenUpdates.size > SEEN_LIMIT) {
    const it = seenUpdates.values().next();
    seenUpdates.delete(it.value);
  }
  return false;
}

// POST /api/max/webhook — события MAX Bot API.
router.post('/webhook', asyncHandler(async (req, res) => {
  const expected = process.env.MAX_WEBHOOK_SECRET || '';
  const got = req.get('X-Max-Bot-Api-Secret') || '';
  if (!expected) {
    console.warn('[max] MAX_WEBHOOK_SECRET не задан — webhook отклонён');
    return res.status(503).json({ error: 'MAX webhook не настроен' });
  }
  const a = Buffer.from(expected);
  const b = Buffer.from(got);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(403).json({ error: 'forbidden' });
  }

  const update = req.body || {};
  const dedupKey = `${update.update_type}:${update.timestamp}:${update.chat_id || ''}:${update.user?.user_id || ''}`;
  if (isDuplicate(dedupKey)) return res.json({ ok: true });

  // MAX требует быстрый ответ 200, иначе повторяет доставку. Отвечаем сразу,
  // а обработку события выполняем асинхронно.
  res.json({ ok: true });

  void (async () => {
    try {
      let authHandled = false;
      if (update.update_type === 'bot_started' || update.update_type === 'bot_added') {
        const result = await confirmByBotStart({
          payload: update.payload,
          maxUserId: update.user?.user_id,
          chatId: update.chat_id,
          username: update.user?.username,
          name: update.user?.name,
        });
        authHandled = result.handled === true;
      }
      // Остальные события (меню бота, публикация, кнопки) обрабатывает бот.
      if (!authHandled && ['bot_started', 'bot_added', 'message_created', 'message_callback'].includes(update.update_type)) {
        await handleMaxMessage(update);
      }
    } catch (err) {
      console.error('[max] webhook error:', err.message);
    }
  })();
}));

// POST /api/max/auth/init
router.post('/auth/init', maxAuthLimiter, asyncHandler(async (req, res) => {
  const session = await createAuthSession({ platform: platformOf(req) });
  res.json({
    id: session.id,
    token: session.token,
    link: session.link,
    expires_at: session.expiresAt,
    ttl: session.ttl,
  });
}));

// GET /api/max/auth/status/:id
router.get('/auth/status/:id', maxStatusLimiter, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const session = await getAuthSession(req.params.id);
  if (!session) return res.status(404).json({ error: 'Сессия не найдена' });
  res.json({
    id: session.id,
    status: session.status,
    mode: session.mode,
    max_username: session.max_username,
    expires_at: session.expires_at,
  });
}));

// POST /api/max/auth/complete
router.post('/auth/complete', maxAuthLimiter, asyncHandler(async (req, res) => {
  const { id, token } = req.body || {};
  try {
    const result = await completeAuthSession({ id, token, req, res });
    res.json(result);
  } catch (err) {
    if (err instanceof MaxAuthError) {
      return res.status(err.status).json({ error: err.message });
    }
    throw err;
  }
}));

// POST /api/max/auth/link/init
router.post('/auth/link/init', auth, maxAuthLimiter, asyncHandler(async (req, res) => {
  const session = await createAuthSession({ platform: platformOf(req), mode: 'link', linkProfileId: req.user.id });
  res.json({
    id: session.id,
    token: session.token,
    link: session.link,
    expires_at: session.expiresAt,
    ttl: session.ttl,
  });
}));

// DELETE /api/max/auth/link
router.delete('/auth/link', auth, asyncHandler(async (req, res) => {
  await unlinkMaxAccount(req.user.id);
  res.json({ ok: true });
}));

// ============================================================
// AUTH (user)
// ============================================================

// GET /api/max/link-status
router.get('/link-status', auth, asyncHandler(async (req, res) => {
  const userId = req.user.id;
  const { rows } = await pool.query(
    `SELECT ma.id, ma.max_user_id, ma.max_username, ma.max_first_name, ma.max_chat_id, ma.linked_at
     FROM max_accounts ma
     WHERE ma.profile_id = $1
     ORDER BY ma.linked_at DESC`,
    [userId]
  );
  res.json({ linked: rows.length > 0, accounts: rows });
}));

// POST /api/max/link
router.post('/link', auth, asyncHandler(async (req, res) => {
  const userId = req.user.id;
  const code = createMaxLinkCode(userId);
  const instructions =
    `Откройте MAX (VK), найдите нашего бота и начните диалог.\n` +
    `Бот предложит ввести код привязки: ${code}\n\n` +
    `Код действителен 15 минут.`;
  res.json({ code, instructions });
}));

// POST /api/max/unlink
router.post('/unlink', auth, asyncHandler(async (req, res) => {
  await unlinkMaxAccount(req.user.id);
  cache.del('settings:singleton');
  res.json({ ok: true });
}));

// GET /api/max/settings
router.get('/settings', auth, asyncHandler(async (req, res) => {
  const userId = req.user.id;
  const { rows } = await pool.query(
    `SELECT max_enabled, max_chat_id, max_categories FROM notification_settings WHERE user_id = $1`,
    [userId]
  );
  const s = rows[0] || {};
  res.json({
    max_enabled: s.max_enabled === true,
    max_chat_id: s.max_chat_id || '',
    categories: s.max_categories || {},
  });
}));

// PUT /api/max/settings
router.put('/settings', auth, asyncHandler(async (req, res) => {
  const userId = req.user.id;
  const b = req.body || {};
  const categories = b.categories || {};
  const maxEnabled = b.max_enabled !== undefined ? Boolean(b.max_enabled) : undefined;

  await pool.query(
    `INSERT INTO notification_settings (user_id, max_enabled, max_categories)
     VALUES ($1, COALESCE($2, false), $3::jsonb)
     ON CONFLICT (user_id) DO UPDATE SET
       max_enabled = COALESCE(EXCLUDED.max_enabled, notification_settings.max_enabled),
       max_categories = EXCLUDED.max_categories,
       updated_at = now()`,
    [userId, maxEnabled ?? false, JSON.stringify(categories)]
  );
  res.json({ ok: true, categories });
}));

// ============================================================
// ADMIN
// ============================================================

// GET /api/max/admin/bot/status
router.get('/admin/bot/status', auth, adminOnly, asyncHandler(async (req, res) => {
  const bot = await getMaxBotStatus();
  res.json({ bot });
}));

// POST /api/max/admin/bot/start
router.post('/admin/bot/start', auth, adminOnly, asyncHandler(async (req, res) => {
  const result = await startMaxBot();
  const bot = await getMaxBotStatus();
  res.json({ ...result, bot });
}));

// POST /api/max/admin/bot/stop
router.post('/admin/bot/stop', auth, adminOnly, asyncHandler(async (req, res) => {
  const result = await stopMaxBot();
  const bot = await getMaxBotStatus();
  res.json({ ...result, bot });
}));

export default router;
