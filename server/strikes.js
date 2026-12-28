/**
 * Страйки пользователей за подтверждённые жалобы.
 *
 * Каждое наказание по жалобе (скрытие/блокировка объявления, отзыва,
 * сторис, сообщения, магазина) даёт нарушителю страйк. При накоплении
 * STRIKE_LIMIT аккаунт блокируется автоматически:
 *   - профиль: is_blocked, причина, кто заблокировал;
 *   - все сессии отзываются;
 *   - активные объявления уходят в 'blocked';
 *   - магазины пользователя деактивируются.
 *
 * Сотрудников (admin/operator) автоблокировка не трогает — ими занимается
 * администратор вручную.
 */

export const STRIKE_LIMIT = 3;

const STAFF_ROLES = ['admin', 'operator', 'senior_operator'];

/**
 * Начисляет страйк в рамках уже открытой транзакции модерации.
 * @returns {{ strikes: number, blocked: boolean, staff?: boolean }}
 */
export async function applyStrike(client, { userId, moderatorId, reason }) {
  if (!userId) return { strikes: 0, blocked: false };

  const { rows } = await client.query(
    `UPDATE profiles
        SET strikes = strikes + 1, strikes_updated_at = now()
      WHERE id = $1
      RETURNING strikes, is_blocked, role`,
    [userId]
  );
  const row = rows[0];
  if (!row) return { strikes: 0, blocked: false };
  if (row.is_blocked || row.strikes < STRIKE_LIMIT) {
    return { strikes: row.strikes, blocked: false };
  }
  if (STAFF_ROLES.includes(row.role)) {
    return { strikes: row.strikes, blocked: false, staff: true };
  }

  const blockReason = `Автоблокировка: ${row.strikes} подтверждённые жалобы`;
  await client.query(
    `UPDATE profiles
        SET is_blocked = true, blocked_at = now(), blocked_by = $1, blocked_reason = $2
      WHERE id = $3`,
    [moderatorId, blockReason, userId]
  );
  await client.query(
    `UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
    [userId]
  );
  await client.query(
    `UPDATE listings SET status = 'blocked'
      WHERE user_id = $1 AND status IN ('active', 'boosted', 'pending')`,
    [userId]
  );
  await client.query(
    `UPDATE companies SET is_active = false, updated_at = now()
      WHERE user_id = $1 AND is_active = true`,
    [userId]
  );
  return { strikes: row.strikes, blocked: true };
}
