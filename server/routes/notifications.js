import express from 'express';
import pool from '../db.js';
import { auth, asyncHandler } from '../auth.js';
import { sendToUser } from '../ws.js';
import { countUnread, getNotificationSettings, getGlobalNotificationSettings } from '../notifications.js';

const router = express.Router();

// ---------------------------------------------------------------------------
// GET /api/notifications/unread-count — number of unread notifications
// (used by the header badge, polled every ~30s)
// ---------------------------------------------------------------------------
router.get(
  '/unread-count',
  auth,
  asyncHandler(async (req, res) => {
    const count = await countUnread(req.user.id);
    res.json({ count });
  })
);

// ---------------------------------------------------------------------------
// GET /api/notifications — list the user's notifications
// ---------------------------------------------------------------------------
router.get(
  '/',
  auth,
  asyncHandler(async (req, res) => {
    const limit = Math.min(parseInt(req.query.limit, 10) || 50, 200);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const { rows } = await pool.query(
      `SELECT * FROM notifications WHERE user_id = $1
       ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
      [req.user.id, limit, offset]
    );
    const unread = await countUnread(req.user.id);
    res.json({ notifications: rows, unread });
  })
);

// ---------------------------------------------------------------------------
// POST /api/notifications/:id/read — mark one notification as read
// ---------------------------------------------------------------------------
router.post(
  '/:id/read',
  auth,
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `UPDATE notifications SET read = true
       WHERE id = $1 AND user_id = $2 RETURNING *`,
      [req.params.id, req.user.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Уведомление не найдено' });
    }
    res.json({ notification: rows[0] });
  })
);

// ---------------------------------------------------------------------------
// POST /api/notifications/read-all — mark all as read
// ---------------------------------------------------------------------------
router.post(
  '/read-all',
  auth,
  asyncHandler(async (req, res) => {
    await pool.query(
      `UPDATE notifications SET read = true WHERE user_id = $1 AND read = false`,
      [req.user.id]
    );
    res.json({ message: 'Все уведомления прочитаны' });
  })
);

// ---------------------------------------------------------------------------
// GET /api/notifications/settings — per-user channel toggles
// ---------------------------------------------------------------------------
router.get(
  '/settings',
  auth,
  asyncHandler(async (req, res) => {
    const settings = await getNotificationSettings(req.user.id);
    res.json({ settings });
  })
);

// ---------------------------------------------------------------------------
// PUT /api/notifications/settings — update per-user channel toggles
// ---------------------------------------------------------------------------
router.put(
  '/settings',
  auth,
  asyncHandler(async (req, res) => {
    const { email, site } = req.body || {};
    const emailBool = typeof email === 'boolean' ? email : true;
    const siteBool = typeof site === 'boolean' ? site : true;

    // Канал telegram снят миграцией 062 вместе с колонкой. Здесь его больше
    // нельзя упоминать: запрос к удалённой колонке уронил бы всю настройку.
    const { rows } = await pool.query(
      `INSERT INTO notification_settings (user_id, email, site)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE SET
         email = EXCLUDED.email,
         site = EXCLUDED.site,
         updated_at = now()
       RETURNING email, site`,
      [req.user.id, emailBool, siteBool]
    );
    res.json({ settings: rows[0] });
  })
);

// ---------------------------------------------------------------------------
// GET /api/notifications/admin-settings — global admin channel toggles
// ---------------------------------------------------------------------------
router.get(
  '/admin-settings',
  auth,
  asyncHandler(async (req, res) => {
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Доступ только для администратора' });
    }
    const settings = await getGlobalNotificationSettings();
    res.json({ settings });
  })
);

// ---------------------------------------------------------------------------
// GET /api/notifications/admin/logs — history of sent broadcasts
// ---------------------------------------------------------------------------
router.get(
  '/admin/logs',
  auth,
  asyncHandler(async (req, res) => {
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Доступ только для администратора' });
    }
    try {
      const { rows } = await pool.query(
        `SELECT id, title, body, type, created_at
         FROM admin_notification_logs ORDER BY created_at DESC LIMIT 50`
      );
      res.json({ logs: rows });
    } catch {
      res.json({ logs: [] });
    }
  })
);

// ---------------------------------------------------------------------------
// POST /api/notifications/admin/send — broadcast push to all users
// ---------------------------------------------------------------------------
router.post(
  '/admin/send',
  auth,
  asyncHandler(async (req, res) => {
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Доступ только для администратора' });
    }
    const { title, body, type } = req.body;
    if (!title || !body) {
      return res.status(400).json({ error: 'Заполните заголовок и текст' });
    }

    const { rows: users } = await pool.query(
      `SELECT id FROM profiles WHERE role != 'deleted'`
    );

    let sent = 0;
    for (const u of users) {
      try {
        const { rows: created } = await pool.query(
          `INSERT INTO notifications (user_id, type, title, message, link)
           VALUES ($1, $2, $3, $4, $5) RETURNING *`,
          [u.id, type || 'info', title, body, null]
        );
        // Раньше админ-рассылка писала строку в БД, но не уведомляла онлайн
        // клиентов — колокольчик обновлялся только через 60 сек опросом.
        sendToUser(u.id, { type: 'notification', notification: created[0] });
        sent++;
      } catch {}
    }

    // Also send Expo push to all users (fire-and-forget)
    try {
      const { rows: allTokens } = await pool.query(
        `SELECT user_id, token FROM push_tokens`
      );
      const { Expo } = await import('expo-server-sdk');
      const messages = allTokens
        .filter((t) => Expo.isExpoPushToken(t.token))
        .map((t) => ({
          to: t.token,
          sound: 'default',
          title,
          body,
          data: { type: type || 'info' },
          channelId: 'default',
        }));
      if (messages.length) {
        const expo = new Expo();
        const chunks = expo.chunkPushNotifications(messages);
        for (const chunk of chunks) {
          expo.sendPushNotificationsAsync(chunk).catch(() => {});
        }
      }
    } catch {}

    // Send ntfy to all users (fire-and-forget)
    try {
      const NTFY_URL = process.env.NTFY_URL || 'http://127.0.0.1:2586';
      const NTFY_USER = process.env.NTFY_USER || 'admin';
      const NTFY_PASS = process.env.NTFY_PASS;
      if (!NTFY_PASS) {
        console.warn('[ntfy] NTFY_PASS не задан — массовые ntfy-уведомления отключены (fail-closed)');
      }
      const auth = Buffer.from(`${NTFY_USER}:${NTFY_PASS || ''}`).toString('base64');
      const { rows: allUsers } = await pool.query(`SELECT id FROM profiles WHERE role != 'deleted'`);
      for (const u of (NTFY_PASS ? allUsers : [])) {
        const topic = `okiok-user-${u.id}`;
        fetch(`${NTFY_URL}/${topic}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Basic ${auth}`,
            'Title': title,
            'Tags': type || 'info',
          },
          body: JSON.stringify({ type: type || 'info', title, body }),
        }).catch(() => {});
      }
    } catch {}

    try {
      await pool.query(
        `INSERT INTO admin_notification_logs (title, body, type, sent_count, created_by)
         VALUES ($1, $2, $3, $4, $5)`,
        [title, body, type || 'info', sent, req.user.id]
      );
    } catch {
      try {
        await pool.query(
          `CREATE TABLE IF NOT EXISTS admin_notification_logs (
            id SERIAL PRIMARY KEY,
            title TEXT,
            body TEXT,
            type TEXT DEFAULT 'info',
            sent_count INT DEFAULT 0,
            created_by INT,
            created_at TIMESTAMPTZ DEFAULT now()
          )`
        );
        await pool.query(
          `INSERT INTO admin_notification_logs (title, body, type, sent_count, created_by)
           VALUES ($1, $2, $3, $4, $5)`,
          [title, body, type || 'info', sent, req.user.id]
        );
      } catch {}
    }

    res.json({ message: `Уведомления отправлены ${sent} пользователям`, sent });
  })
);

// ---------------------------------------------------------------------------
// PUT /api/notifications/admin-settings — update global admin channel toggles
// ---------------------------------------------------------------------------
router.put(
  '/admin-settings',
  auth,
  asyncHandler(async (req, res) => {
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Доступ только для администратора' });
    }
    const { admin_email, admin_site } = req.body || {};
    const email = typeof admin_email === 'boolean' ? admin_email : null;
    const site = typeof admin_site === 'boolean' ? admin_site : null;

    // Не переданный канал не сбрасываем: раньше переключение одного тумблера
    // возвращало второй к значению по умолчанию.
    const { rows } = await pool.query(
      `UPDATE global_notification_settings SET
         admin_email = COALESCE($1, admin_email),
         admin_site = COALESCE($2, admin_site),
         updated_at = now()
       WHERE id = 1 RETURNING admin_email, admin_site`,
      [email, site]
    );
    res.json({ settings: rows[0] });
  })
);

export default router;