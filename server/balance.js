import pool from './db.js';
import { badRequest } from './errors.js';

/**
 * Ручная корректировка баланса администратором.
 * direction: 'topup' (начислить) | 'withdrawal' (списать).
 *
 * Живёт здесь, а не в orders.js, потому что после удаления безопасных сделок
 * и аукционов баланс обслуживает только платные услуги (продвижение).
 * Списание защищено `AND balance >= $1`, поэтому баланс не уйдёт в минус.
 */
export async function adjustBalance(userId, amount, direction, reference = '', comment = '') {
  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt <= 0) throw badRequest('Некорректная сумма');

  const isTopUp = direction === 'topup';
  const sql = isTopUp
    ? `UPDATE profiles SET balance = balance + $1 WHERE id = $2 RETURNING balance, held_amount`
    : `UPDATE profiles SET balance = balance - $1 WHERE id = $2 AND balance >= $1 RETURNING balance, held_amount`;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const upd = await client.query(sql, [amt, userId]);
    if (upd.rowCount === 0) {
      if (isTopUp) throw badRequest('Пользователь не найден');
      const { rows: exists } = await client.query('SELECT balance FROM profiles WHERE id = $1', [userId]);
      if (exists.length === 0) throw badRequest('Пользователь не найден');
      throw badRequest(`Недостаточно средств. Нужно ${amt} ₽`);
    }
    await client.query(
      `INSERT INTO order_transactions (order_id, type, amount, ${isTopUp ? 'to_user_id' : 'from_user_id'}, status, reference, comment)
       VALUES (NULL, $1, $2, $3, 'completed', $4, $5)`,
      [isTopUp ? 'topup' : 'withdrawal', amt, userId, reference, comment]
    );
    await client.query('COMMIT');
    return upd.rows[0];
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

/**
 * Списание баланса (внутренняя функция).
 * В транзакции: проверяет баланс, списывает, пишет ledger.
 * client — активный клиент из pool.connect() (транзакция).
 */
export async function deductBalance(userId, amount, reference, comment, client) {
  const r = await client.query(
    `UPDATE profiles SET balance = balance - $1 WHERE id = $2 AND balance >= $1
     RETURNING balance`,
    [amount, userId]
  );
  if (r.rowCount === 0) {
    const message = `Недостаточно средств. Нужно ${amount} ₽`;
    const e = new Error(message);
    e.status = 400;
    e.publicMessage = message;
    throw e;
  }
  await client.query(
    `INSERT INTO order_transactions (order_id, type, amount, from_user_id, status, reference, comment)
     VALUES (NULL, 'withdrawal', $1, $2, 'completed', $3, $4)`,
    [amount, userId, reference, comment]
  );
  return r.rows[0];
}

/**
 * Проверка и сброс бесплатных сторис в новом месяце.
 */
export async function resetFreeStoriesIfNeeded(userId, client) {
  const currentMonth = new Date().toISOString().slice(0, 7); // "2026-08"
  const row = (await client.query(
    'SELECT free_stories_month FROM profiles WHERE id = $1', [userId]
  )).rows[0];
  if (row && row.free_stories_month !== currentMonth) {
    await client.query(
      'UPDATE profiles SET free_stories_used = 0, free_stories_month = $1 WHERE id = $2',
      [currentMonth, userId]
    );
  }
}

/**
 * Оплата продления шопса.
 *
 * Стоит столько же, сколько публикация (100 ₽), но НЕ расходует
 * месячные бесплатные публикации. Иначе продление было бы способом
 * обойти лимит: опубликовать три, продлить их же бесплатно — и
 * получить неограниченное число живых шопсов.
 */
export async function chargeForStoryExtension(userId, client) {
  const STORY_PRICE = 100;

  const profile = (
    await client.query('SELECT balance FROM profiles WHERE id = $1', [userId])
  ).rows[0];
  if (!profile) {
    const e = new Error('Пользователь не найден');
    e.status = 400;
    e.publicMessage = e.message;
    throw e;
  }
  if (Number(profile.balance) < STORY_PRICE) {
    const message = `Недостаточно средств для продления. Нужно ${STORY_PRICE} ₽, на балансе ${Number(profile.balance)} ₽`;
    const e = new Error(message);
    e.status = 400;
    e.publicMessage = message;
    throw e;
  }

  await deductBalance(userId, STORY_PRICE, 'story_extend', 'Продление шопса', client);
  return { charged: STORY_PRICE };
}

/**
 * Попытка списать за шопс: первые 3 в месяц бесплатны, потом 100 ₽.
 * Возвращает { charged, free_remaining }.
 */
export async function chargeForStory(userId, client) {
  // Блокируем строку профиля на время транзакции: иначе две параллельные
  // публикации обе прочитают free_stories_used = 2 и обе получат бесплатно —
  // лимит в 3 бесплатных шопса обходился конкурентными запросами.
  await client.query('SELECT 1 FROM profiles WHERE id = $1 FOR UPDATE', [userId]);
  await resetFreeStoriesIfNeeded(userId, client);
  const row = (await client.query(
    'SELECT free_stories_used FROM profiles WHERE id = $1', [userId]
  )).rows[0];
  const used = row?.free_stories_used ?? 0;
  const FREE_LIMIT = 3;
  const STORY_PRICE = 100;

  if (used < FREE_LIMIT) {
    await client.query(
      'UPDATE profiles SET free_stories_used = free_stories_used + 1 WHERE id = $1',
      [userId]
    );
    return { charged: 0, free_remaining: FREE_LIMIT - used - 1 };
  }

  // Платная сторис
  const profile = (await client.query('SELECT balance FROM profiles WHERE id = $1', [userId])).rows[0];
  if (Number(profile.balance) < STORY_PRICE) {
    const message = `Недостаточно средств для сторис. Нужно ${STORY_PRICE} ₽, на балансе ${Number(profile.balance)} ₽`;
    const e = new Error(message);
    e.status = 400;
    e.publicMessage = message;
    throw e;
  }
  await deductBalance(userId, STORY_PRICE, 'story', 'Публикация сторис', client);
  return { charged: STORY_PRICE, free_remaining: 0 };
}
