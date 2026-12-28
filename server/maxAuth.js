/**
 * MAX-авторизация: вход, регистрация и привязка аккаунта через MAX-бота.
 *
 * Схема:
 *  1. Клиент (сайт или Flutter) вызывает POST /api/max/auth/init и получает
 *     одноразовый токен + ссылку на бота (https://max.ru/<bot>?start=<token>).
 *  2. Пользователь запускает бота; MAX присылает webhook `bot_started`
 *     с payload = токен. Сессия помечается confirmed.
 *  3. Клиент опрашивает статус и вызывает POST /api/max/auth/complete
 *     с id и токеном; сервер атомарно завершает сессию и выдаёт сессию OkiOk.
 *
 * В БД хранится только SHA-256 от токена, сам токен нигде не сохраняется.
 */

import crypto from 'node:crypto';
import pool from './db.js';
import { sendMaxMessage } from './max.js';
import { getUserById, signToken, createSession, cookieOptions } from './auth.js';

const TOKEN_TTL_SECONDS = Math.max(60, Number(process.env.MAX_AUTH_TOKEN_TTL) || 300);

export const MAX_BOT_USERNAME = process.env.MAX_BOT_USERNAME || 'id930704293251_bot';

export class MaxAuthError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function maxBotLink(token) {
  return `https://max.ru/${MAX_BOT_USERNAME}?start=${encodeURIComponent(token)}`;
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

/** Создаёт одноразовую сессию авторизации. */
export async function createAuthSession({ platform = 'web', mode = 'login', linkProfileId = null } = {}) {
  const token = crypto.randomBytes(32).toString('base64url');
  const { rows } = await pool.query(
    `INSERT INTO max_auth_sessions (token_hash, mode, platform, link_profile_id, expires_at)
     VALUES ($1, $2, $3, $4, now() + ($5::bigint * interval '1 second'))
     RETURNING id, expires_at`,
    [
      hashToken(token),
      mode === 'link' ? 'link' : 'login',
      platform === 'android' ? 'android' : 'web',
      linkProfileId,
      TOKEN_TTL_SECONDS,
    ]
  );
  const row = rows[0];
  return { id: row.id, token, link: maxBotLink(token), expiresAt: row.expires_at, ttl: TOKEN_TTL_SECONDS };
}

/** Статус сессии для опроса клиентом. */
export async function getAuthSession(id) {
  const { rows } = await pool.query(
    `SELECT id, status, mode, platform, max_username, created_at, expires_at, confirmed_at, completed_at
     FROM max_auth_sessions WHERE id = $1`,
    [id]
  );
  const row = rows[0];
  if (!row) return null;
  if (row.status === 'pending' && new Date(row.expires_at).getTime() < Date.now()) {
    row.status = 'expired';
  }
  return row;
}

/**
 * Обрабатывает запуск бота: подтверждает сессию по payload.
 * MAX User ID берётся только из проверенного webhook-события.
 */
export async function confirmByBotStart({ payload, maxUserId, chatId, username, name }) {
  if (!payload || !maxUserId) return { handled: false };
  const { rows } = await pool.query(
    `UPDATE max_auth_sessions
     SET status = 'confirmed',
         max_user_id = $2,
         max_chat_id = $3,
         max_username = $4,
         confirmed_at = now()
     WHERE token_hash = $1
       AND status = 'pending'
       AND expires_at > now()
     RETURNING id, mode`,
    [hashToken(payload), maxUserId, String(chatId || ''), username || name || null]
  );
  const session = rows[0];
  if (!session) return { handled: false };

  const text = session.mode === 'link'
    ? '✅ MAX подтверждён. Вернитесь в OkiOk, чтобы завершить привязку.'
    : '✅ Подтверждено! Вернитесь в OkiOk — вход выполнится автоматически.';
  sendMaxMessage(chatId, text).catch(() => {});
  return { handled: true, id: session.id, mode: session.mode };
}

/** Атомарно завершает сессию: выдаёт JWT-сессию OkiOk или привязывает MAX. */
export async function completeAuthSession({ id, token, req, res }) {
  if (!id || !token) throw new MaxAuthError('Не хватает параметров', 400);
  const { rows } = await pool.query(
    `UPDATE max_auth_sessions
     SET status = 'completed', completed_at = now()
     WHERE id = $1
       AND token_hash = $2
       AND status = 'confirmed'
       AND expires_at > now()
     RETURNING id, mode, max_user_id, max_chat_id, max_username, link_profile_id`,
    [id, hashToken(token)]
  );
  const session = rows[0];
  if (!session) throw new MaxAuthError('Подтверждение не найдено или истекло', 410);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    if (session.mode === 'link') {
      if (!session.link_profile_id) throw new MaxAuthError('Сессия привязки недействительна', 400);
      const { rows: existing } = await client.query(
        `SELECT profile_id FROM max_accounts WHERE max_user_id = $1`,
        [session.max_user_id]
      );
      if (existing[0] && existing[0].profile_id !== session.link_profile_id) {
        throw new MaxAuthError('Этот MAX уже привязан к другому аккаунту OkiOk', 409);
      }
      await client.query(
        `INSERT INTO max_accounts (profile_id, max_user_id, max_username, max_chat_id, is_primary)
         VALUES ($1, $2, $3, $4, true)
         ON CONFLICT (max_user_id) DO UPDATE SET
           profile_id = EXCLUDED.profile_id,
           max_username = EXCLUDED.max_username,
           max_chat_id = EXCLUDED.max_chat_id,
           updated_at = now()`,
        [session.link_profile_id, session.max_user_id, session.max_username, session.max_chat_id]
      );
      await client.query(
        `INSERT INTO notification_settings (user_id, max_enabled, max_chat_id)
         VALUES ($1, true, $2)
         ON CONFLICT (user_id) DO UPDATE SET max_enabled = true, max_chat_id = EXCLUDED.max_chat_id, updated_at = now()`,
        [session.link_profile_id, session.max_chat_id]
      );
      await client.query('COMMIT');
      return { linked: true, user: await getUserById(session.link_profile_id) };
    }

    // Вход или регистрация: MAX ID → профиль.
    const { rows: accounts } = await client.query(
      `SELECT profile_id FROM max_accounts WHERE max_user_id = $1`,
      [session.max_user_id]
    );
    let profileId = accounts[0]?.profile_id;
    let created = false;
    if (!profileId) {
      const { rows: profiles } = await client.query(
        `INSERT INTO profiles (email, name, password_hash)
         VALUES ($1, $2, '')
         RETURNING id`,
        [`max_${session.max_user_id}@users.okiok.ru`, session.max_username || 'Пользователь MAX']
      );
      profileId = profiles[0].id;
      created = true;
      await client.query(
        `INSERT INTO max_accounts (profile_id, max_user_id, max_username, max_chat_id, is_primary)
         VALUES ($1, $2, $3, $4, true)
         ON CONFLICT (max_user_id) DO UPDATE SET
           profile_id = EXCLUDED.profile_id,
           max_username = EXCLUDED.max_username,
           max_chat_id = EXCLUDED.max_chat_id,
           updated_at = now()`,
        [profileId, session.max_user_id, session.max_username, session.max_chat_id]
      );
    } else {
      await client.query(
        `UPDATE max_accounts
         SET max_username = COALESCE($2, max_username), max_chat_id = COALESCE($3, max_chat_id), updated_at = now()
         WHERE max_user_id = $1`,
        [session.max_user_id, session.max_username, session.max_chat_id]
      );
    }
    await client.query(`UPDATE max_auth_sessions SET profile_id = $2 WHERE id = $1`, [id, profileId]);
    await client.query('COMMIT');

    const user = await getUserById(profileId);
    if (!user) throw new MaxAuthError('Пользователь не найден', 404);
    if (user.is_blocked) throw new MaxAuthError('Аккаунт заблокирован', 403);

    const sessionToken = signToken({ id: user.id, role: user.role });
    await createSession(user.id, sessionToken);
    res.cookie('token', sessionToken, cookieOptions(req));
    return { token: sessionToken, user, created };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Отвязывает MAX от текущего пользователя. */
export async function unlinkMaxAccount(profileId) {
  await pool.query(`DELETE FROM max_accounts WHERE profile_id = $1`, [profileId]);
  await pool.query(
    `UPDATE notification_settings SET max_enabled = false, max_chat_id = '', updated_at = now() WHERE user_id = $1`,
    [profileId]
  );
}
