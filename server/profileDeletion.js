import bcrypt from 'bcryptjs';
import pool from './db.js';

/**
 * Отложенное удаление профиля (30 дней).
 *
 * - Пользователь запрашивает удаление: ставится `profiles.deletion_requested_at`.
 * - В течение 30 дней аккаунт продолжает работать, удаление можно отменить.
 * - По истечении срока `processPendingDeletions()` удаляет профиль (каскады
 *   чистят связанные данные). Если строка профиля удерживается финансовыми /
 *   модераторскими записями (FK ON DELETE NO ACTION), профиль обезличивается:
 *   персональные данные затираются, а история платежей/споров сохраняется.
 */

export const GRACE_DAYS = 30;

export async function requestProfileDeletion(userId) {
  const { rows } = await pool.query(
    `UPDATE profiles
        SET deletion_requested_at = COALESCE(deletion_requested_at, now())
      WHERE id = $1
      RETURNING deletion_requested_at`,
    [userId]
  );
  return rows[0]?.deletion_requested_at ?? null;
}

export async function cancelProfileDeletion(userId) {
  await pool.query('UPDATE profiles SET deletion_requested_at = NULL WHERE id = $1', [userId]);
}

/** Затирает персональные данные, сохраняя связанные финансовые записи. */
async function anonymizeProfile(id) {
  const scramble = await bcrypt.hash(`deleted-${id}-${Date.now()}`, 10);
  await pool.query(
    `UPDATE profiles
        SET email = 'deleted+' || id || '@okiok.invalid',
            name = 'Удалённый пользователь',
            phone = '',
            password_hash = $2,
            avatar = NULL,
            business_name = NULL,
            business_logo = NULL,
            business_description = NULL,
            vk_id = NULL,
            birthday = NULL,
            is_blocked = true,
            deletion_requested_at = NULL
      WHERE id = $1`,
    [id, scramble]
  );
  // Личные каналы и сессии тоже чистим.
  for (const sql of [
    'DELETE FROM sessions WHERE user_id = $1',
    'DELETE FROM push_tokens WHERE user_id = $1',
    'DELETE FROM notifications WHERE user_id = $1',
    'DELETE FROM favorites WHERE user_id = $1',
  ]) {
    try {
      await pool.query(sql, [id]);
    } catch {
      /* таблицы может не быть в старых инсталляциях */
    }
  }
}

/** Удаляет (или обезличивает) профили, у которых истёк 30-дневный срок. */
export async function processPendingDeletions(limit = 50) {
  const { rows } = await pool.query(
    `SELECT id FROM profiles
      WHERE deletion_requested_at IS NOT NULL
        AND deletion_requested_at < now() - ($2 || ' days')::interval
      LIMIT $1`,
    [limit, GRACE_DAYS]
  );
  let deleted = 0;
  let anonymized = 0;
  for (const row of rows) {
    try {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('DELETE FROM profiles WHERE id = $1', [row.id]);
        await client.query('COMMIT');
        deleted++;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    } catch (err) {
      if (err?.code === '23503') {
        // Внешние ключи NO ACTION: удалить нельзя, обезличиваем.
        await anonymizeProfile(row.id);
        anonymized++;
      } else {
        console.error('[profile-deletion] failed for', row.id, err?.message || err);
      }
    }
  }
  return { deleted, anonymized };
}

/** Ежечасная проверка; возвращает функцию остановки. */
export function startProfileDeletionTimer(intervalMs = 60 * 60 * 1000) {
  const tick = () => {
    processPendingDeletions()
      .then((r) => {
        if (r.deleted || r.anonymized) console.info('[profile-deletion] processed:', JSON.stringify(r));
      })
      .catch((err) => console.error('[profile-deletion] timer error:', err?.message || err));
  };
  tick();
  const timer = setInterval(tick, intervalMs);
  if (typeof timer?.unref === 'function') timer.unref();
  return () => clearInterval(timer);
}
