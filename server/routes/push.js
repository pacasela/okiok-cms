import { Router } from 'express';
import { auth } from '../auth.js';
import pool from '../db.js';

const router = Router();

// POST /api/push/subscribe — save push subscription
router.post('/subscribe', auth, async (req, res) => {
  try {
    const { endpoint, keys } = req.body || {};
    if (!endpoint || typeof endpoint !== 'string') return res.status(400).json({ error: 'endpoint required' });
    let u;
    try { u = new URL(endpoint); } catch { return res.status(400).json({ error: 'Некорректный endpoint' }); }
    if (u.protocol !== 'https:') return res.status(400).json({ error: 'Некорректный endpoint' });
    const p256dh = typeof keys?.p256dh === 'string' ? keys.p256dh.slice(0, 512) : '';
    const authKey = typeof keys?.auth === 'string' ? keys.auth.slice(0, 512) : '';
    if (!p256dh || !authKey) return res.status(400).json({ error: 'keys required' });

    await pool.query(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth_key)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth_key = EXCLUDED.auth_key`,
      [req.user.id, endpoint.slice(0, 2048), p256dh, authKey]
    );
    res.json({ ok: true });
  } catch (e) {
    console.error('[push] subscribe:', e.message);
    res.status(500).json({ error: 'Не удалось подписать устройство' });
  }
});

// POST /api/push/unsubscribe
router.post('/unsubscribe', auth, async (req, res) => {
  try {
    const { endpoint } = req.body;
    if (endpoint) {
      await pool.query(`DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2`, [req.user.id, endpoint]);
    }
    res.json({ ok: true });
  } catch (e) {
    res.json({ ok: true });
  }
});

// GET /api/push/vapid-key — return VAPID public key
router.get('/vapid-key', (_req, res) => {
  res.json({ key: process.env.VAPID_PUBLIC_KEY || '' });
});

export default router;
