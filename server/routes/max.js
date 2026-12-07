/**
 * Routes: /api/max — MAX messenger integration.
 *
 * Public:
 *   POST /webhook — placeholder for MAX webhook
 *
 * Auth (user):
 *   GET  /link-status — status of MAX linking
 *   POST /link — start linking (code + instructions)
 *   POST /unlink — unlink
 *   GET  /settings — notification settings
 *   PUT  /settings — save notification settings
 *
 * Admin:
 *   GET  /admin/bot/status — bot status
 *   POST /admin/bot/start — start bot
 *   POST /admin/bot/stop — stop bot
 */

import express from 'express';
import pool from '../db.js';
import { auth, adminOnly, asyncHandler } from '../auth.js';
import { getMaxBotStatus, startMaxBot, stopMaxBot, createMaxLinkCode } from '../maxBot.js';
import cache, { TTL } from '../cache.js';

const router = express.Router();

// ============================================================
// PUBLIC
// ============================================================

// POST /api/max/webhook — placeholder
router.post('/webhook', asyncHandler(async (req, res) => {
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
  const userId = req.user.id;
  // Find and delete all MAX accounts for this profile
  await pool.query(`DELETE FROM max_accounts WHERE profile_id = $1`, [userId]);
  // Clear max_chat_id in notification_settings
  await pool.query(
    `UPDATE notification_settings SET max_enabled = false, max_chat_id = '', updated_at = now() WHERE user_id = $1`,
    [userId]
  );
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
