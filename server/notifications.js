import pool from './db.js';
import { Expo } from 'expo-server-sdk';
import { sendToUser } from './ws.js';
import { sendRuStorePush, deleteRuStoreToken, userHasSupportPush } from './rustorePush.js';
import { isMailEnabled, isSmtpConfigured, sendAdminNotificationEmail } from './mailer.js';

const expo = new Expo();

const NTFY_URL = process.env.NTFY_URL || 'http://127.0.0.1:2586';
const NTFY_USER = process.env.NTFY_USER || 'admin';
const NTFY_PASS = process.env.NTFY_PASS;
let ntfyWarned = false;

async function sendNtfy(userId, title, body, data = {}) {
  if (!NTFY_PASS) {
    if (!ntfyWarned) {
      console.warn('[ntfy] NTFY_PASS не задан — уведомления ntfy отключены (fail-closed)');
      ntfyWarned = true;
    }
    return;
  }
  try {
    const topic = `okiok-user-${userId}`;
    const auth = Buffer.from(`${NTFY_USER}:${NTFY_PASS}`).toString('base64');
    const payload = JSON.stringify({ type: 'notification', title, body, ...data });
    const res = await fetch(`${NTFY_URL}/${topic}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Basic ${auth}`,
        'Title': title,
        'Tags': data.type || 'info',
      },
      body: payload,
    });
    if (!res.ok) {
      console.error('[ntfy] send failed:', res.status, await res.text());
    } else {
      console.log(`[ntfy] sent to user ${userId} topic ${topic}`);
    }
  } catch (err) {
    console.error('[ntfy] error:', err.message);
  }
}

let webPushAvailable = false;
let webPush;
try {
  webPush = await import('web-push');
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    webPush.default.setVapidDetails(
      process.env.VAPID_CONTACT || 'mailto:admin@okiok.ru',
      process.env.VAPID_PUBLIC_KEY,
      process.env.VAPID_PRIVATE_KEY,
    );
    webPushAvailable = true;
    console.log('[push] Web Push VAPID configured');
  } else {
    console.log('[push] VAPID keys not set — browser push disabled');
  }
} catch {
  console.log('[push] web-push package not available — browser push disabled');
}

/**
 * Central notification helper for the board's messaging system.
 *
 * Architecture note: this module is the single place where "send a
 * notification" is performed. It currently writes in-app (site) rows into the
 * `notifications` table. Future stages (Telegram bot, email, browser Push)
 * will hook into the same functions without touching the callers:
 *
 *   - createNotification()            → per-user in-app row + badge
 *   - sendAdminNotifications()        → fan-out to all admins + admin badge
 *
 * The channel toggles are respected here:
 *   - per-user: notification_settings.site
 *   - admins:   global_notification_settings.admin_site
 */

/**
 * Send an Expo push notification to a user's registered devices.
 * Respects the per-user 'site' channel toggle as the push gate.
 */
async function sendExpoPush(userId, title, body, data = {}) {
  try {
    const { rows: tokens } = await pool.query(
      `SELECT token FROM push_tokens WHERE user_id = $1`,
      [userId]
    );
    if (!tokens.length) { console.log('[Push] no tokens for user', userId); return; }

    const messages = tokens
      .filter((t) => Expo.isExpoPushToken(t.token))
      .map((t) => ({
        to: t.token,
        sound: 'default',
        title,
        body,
        data,
        channelId: 'default',
      }));

    if (!messages.length) { console.log('[Push] all tokens invalid for user', userId); return; }

    console.log(`[Push] sending ${messages.length} push(es) to user ${userId}: "${title}"`);
    const chunks = expo.chunkPushNotifications(messages);
    for (const chunk of chunks) {
      try {
        const receipts = await expo.sendPushNotificationsAsync(chunk);
        console.log(`[Push] sent chunk OK, receipts:`, JSON.stringify(receipts).substring(0, 300));
      } catch (err) {
        console.error('[Push] Expo batch error:', err.message);
      }
    }
  } catch (err) {
    console.error('[Push] sendExpoPush error:', err.message);
  }
}

/**
 * Send browser Web Push to a user's registered subscriptions.
 * Fire-and-forget: expired subscriptions are silently cleaned up.
 */
async function sendWebPush(userId, title, body, data = {}) {
  if (!webPushAvailable) return;
  try {
    const { rows: subs } = await pool.query(
      `SELECT endpoint, p256dh, auth_key FROM push_subscriptions WHERE user_id = $1`,
      [userId],
    );
    if (!subs.length) return;

    const payload = JSON.stringify({ title, body, data });

    for (const sub of subs) {
      try {
        await webPush.default.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth_key } },
          payload,
        );
      } catch (err) {
        // 404 / 410 = expired subscription → remove
        if (err.statusCode === 404 || err.statusCode === 410) {
          await pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [sub.endpoint]).catch(() => {});
        } else {
          console.error('[push] web-push error:', err.statusCode || err.message);
        }
      }
    }
  } catch (err) {
    console.error('[push] sendWebPush error:', err.message);
  }
}

export async function getNotificationSettings(userId) {
  const { rows } = await pool.query(
    `SELECT email, site FROM notification_settings WHERE user_id = $1`,
    [userId]
  );
  const s = rows[0];
  return {
    email: s ? s.email : true,
    site: s ? s.site : true,
  };
}

/** Read global admin channel toggles. */
export async function getGlobalNotificationSettings() {
  const { rows } = await pool.query(
    `SELECT admin_email, admin_site FROM global_notification_settings WHERE id = 1`
  );
  const s = rows[0] || {};
  return {
    admin_email: s.admin_email ?? true,
    admin_site: s.admin_site ?? true,
  };
}

/**
 * Creates a single in-app notification for a user (respecting their site
 * channel preference). Returns the created row or null when the channel is off.
 * All delivery channels fan out from here: push, ntfy, browser Push, e-mail.
 */
export async function createNotification({ userId, type = 'message', title = '', message = '', link = '', staffTarget = false }) {
  const settings = await getNotificationSettings(userId);

  if (!settings.site) return null;

  const { rows } = await pool.query(
    `INSERT INTO notifications (user_id, type, title, message, link)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [userId, type, title, message, link || null]
  );

  // Админские/модераторские уведомления при установленном Support-приложении
  // не дублируем в основной клиент. Проверяем один раз: есть ли у сотрудника
  // support-токен и настроен ли support-проект RuStore.
  const preferSupportPush = staffTarget === true && await userHasSupportPush(userId);

  // Send Expo push notification (fire-and-forget)
  if (!preferSupportPush) {
    sendExpoPush(userId, title, message, { type, link: link || '' }).catch(() => {});
  }

  // Send RuStore push notification to native Android clients (fire-and-forget).
  // Токены RuStore не проходят Expo.isExpoPushToken(), поэтому раньше они
  // молча отбрасывались и приложение на Android не получало уведомлений.
  // staffTarget + preferSupport: если у сотрудника есть Support-приложение,
  // админские/модераторские push уходят только в него, а не в основное.
  sendRuStorePush(
    userId,
    title,
    message,
    { type, link: link || '' },
    deleteRuStoreToken,
    { preferSupport: staffTarget === true },
  ).catch(() => {});

  // Send ntfy push notification (fire-and-forget)
  sendNtfy(userId, title, message, { type, link: link || '' }).catch(() => {});

  // Send browser Web Push (fire-and-forget)
  sendWebPush(userId, title, message, { type, link: link || '' }).catch(() => {});

  // Real-time: push to user's WebSocket connections
  sendToUser(userId, {
    type: 'notification',
    notification: rows[0],
  });

  return rows[0];
}

/**
 * Creates a notification for every admin. Respects the global admin site
 * channel.
 */
export async function sendAdminNotifications({ type = 'message', title = '', message = '', link = '' }) {
  const settings = await getGlobalNotificationSettings();
  if (!settings.admin_site && !settings.admin_email) return [];

  const { rows: admins } = await pool.query(
    `SELECT id, email FROM profiles WHERE role = 'admin' AND COALESCE(is_blocked, false) = false`
  );

  const created = [];
  if (settings.admin_site) {
    for (const admin of admins) {
      const n = await createNotification({
        userId: admin.id,
        type,
        title,
        message,
        link,
        staffTarget: true,
      });
      if (n) created.push(n);
    }
  }

  // Email-канал администраторов: учитывает тумблер admin_email и настройки
  // SMTP. Отправка не блокирует основной запрос; ошибки писем не ломают
  // in-app уведомления.
  if (settings.admin_email && admins.length) {
    const emails = [...new Set(
      admins
        .map((a) => String(a.email || '').trim().toLowerCase())
        .filter((e) => e && e.includes('@'))
    )];
    if (emails.length) {
      void (async () => {
        try {
          if (!(await isMailEnabled()) || !(await isSmtpConfigured())) return;
          await Promise.allSettled(
            emails.map((email) => sendAdminNotificationEmail(email, { title, message, link }))
          );
        } catch (err) {
          console.error('[notify] admin email error:', err.message);
        }
      })();
    }
  }
  return created;
}

// Notify all staff (admins + operators) — used for support ticket replies
export async function sendStaffNotifications({ type = 'message', title = '', message = '', link = '' }) {
  const settings = await getGlobalNotificationSettings();

  if (!settings.admin_site) return [];

  const { rows: staff } = await pool.query(
    `SELECT id FROM profiles WHERE role IN ('admin', 'operator', 'senior_operator')`
  );

  const created = [];
  for (const s of staff) {
    const n = await createNotification({
      userId: s.id,
      type,
      title,
      message,
      link,
      staffTarget: true,
    });
    if (n) created.push(n);
  }
  return created;
}

/** Counts unread notifications for a user (for the header badge). */
export async function countUnread(userId) {
  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS count FROM notifications
     WHERE user_id = $1 AND read = false`,
    [userId]
  );
  return rows[0]?.count ?? 0;
}