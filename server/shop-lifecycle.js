/**
 * Жизненный цикл личных шопсов.
 *
 * Срок — 14 дней (USER_SHOP_TTL_DAYS в routes/stories.js). За 3 дня
 * до конца продавцу уходит напоминание с предложением продлить;
 * если он не продлил, шопс удаляется вместе со своим товаром.
 *
 * Товар шопса помечен is_shop_product и скрыт из поиска, лент и
 * категорий (listings.js), поэтому оставить его после удаления шопса
 * значит получить запись, которую не видит ни один интерфейс.
 * Удаляем только такие — обычное объявление, которое пользователь
 * привязал к шопсу, трогать нельзя.
 *
 * Функция идемпотентна и безопасна при параллельном запуске:
 * оба прохода отбирают строки FOR UPDATE SKIP LOCKED и держат блокировку
 * до COMMIT на одном клиенте — отдельный pool.query здесь терял бы её
 * сразу после выборки, и два процесса могли обработать один шопс.
 */

import pool from './db.js';
import { createNotification } from './notifications.js';

/** Сколько дней живёт личный шопс. Держим в одном месте с маршрутами. */
export const USER_SHOP_TTL_DAYS = 14;
/** За сколько дней до конца приходит напоминание. */
export const USER_SHOP_REMINDER_DAYS = 3;

/**
 * Отправить напоминания о скором окончании срока.
 * @returns {number} сколько шопсов получили напоминание
 */
export async function remindExpiringShops() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Выборка и UPDATE маркера — на ОДНОМ клиенте в одной транзакции:
    // FOR UPDATE удерживается до COMMIT, поэтому параллельный обход
    // (SKIP LOCKED) не возьмёт те же строки и не продублирует напоминания.
    const { rows } = await client.query(
      `SELECT s.id, s.user_id, s.expires_at
         FROM user_stories s
        WHERE s.is_active = true
          AND s.expiry_notified_at IS NULL
          AND s.expires_at > now()
          AND s.expires_at <= now() + ($1 || ' days')::interval
        ORDER BY s.expires_at ASC
        LIMIT 500
        FOR UPDATE SKIP LOCKED`,
      [String(USER_SHOP_REMINDER_DAYS)]
    );

    for (const shop of rows) {
      const daysLeft = Math.max(
        0,
        Math.ceil((new Date(shop.expires_at) - Date.now()) / (24 * 60 * 60 * 1000))
      );

      try {
        await createNotification({
          userId: shop.user_id,
          type: 'info',
          title: 'Шопс скоро исчезнет',
          message:
            `До окончания шопса осталось ${daysLeft} ${plural(daysLeft, 'день', 'дня', 'дней')}. ` +
            `Продлите его, чтобы он остался в ленте.`,
          link: '/dashboard',
        });
      } catch (err) {
        // Отмечаем даже при ошибке отправки: иначе неудачный запрос
        // повторял бы уведомление на каждом обходе. Лучше потерять одно
        // напоминание, чем слать двадцать.
        console.error('[shop-lifecycle] напоминание не отправлено:', err.message);
      }

      await client.query(
        'UPDATE user_stories SET expiry_notified_at = now() WHERE id = $1',
        [shop.id]
      );
    }

    await client.query('COMMIT');
    return rows.length;
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[shop-lifecycle] напоминания не отправлены:', err.message);
    return 0;
  } finally {
    client.release();
  }
}

/**
 * Удалить шопсы, срок которых истёк.
 * @returns {number} сколько шопсов удалено
 */
export async function deleteExpiredShops() {
  const client = await pool.connect();
  let deleted = 0;
  try {
    await client.query('BEGIN');

    // Выборка с блокировкой и удаление — одна транзакция на одном клиенте.
    const { rows } = await client.query(
      `SELECT s.id, s.listing_id
         FROM user_stories s
        WHERE s.is_active = true AND s.expires_at <= now()
        ORDER BY s.expires_at ASC
        LIMIT 500
        FOR UPDATE OF s SKIP LOCKED`
    );

    for (const shop of rows) {
      // Перечитываем состояние внутри транзакции: шопс мог быть продлён
      // или деактивирован между выборкой и удалением.
      const fresh = (await client.query(
        `SELECT s.id, s.listing_id, s.is_active, s.expires_at
           FROM user_stories s
          WHERE s.id = $1
          FOR UPDATE`,
        [shop.id]
      )).rows[0];
      if (!fresh || !fresh.is_active || new Date(fresh.expires_at) > Date.now()) continue;

      const removed = await client.query(
        `DELETE FROM user_stories
          WHERE id = $1 AND is_active = true AND expires_at <= now()
          RETURNING id`,
        [fresh.id]
      );
      if (removed.rowCount === 0) continue;

      if (fresh.listing_id) {
        await client.query(
          `DELETE FROM listings WHERE id = $1 AND is_shop_product = true`,
          [fresh.listing_id]
        );
      }
      deleted += 1;
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[shop-lifecycle] удаление просроченных не удалось:', err.message);
    return 0;
  } finally {
    client.release();
  }

  return deleted;
}

/** Один полный проход: сначала напоминания, потом удаление. */
export async function runShopLifecycle() {
  try {
    const reminded = await remindExpiringShops();
    const deleted = await deleteExpiredShops();
    if (reminded > 0 || deleted > 0) {
      console.log(
        `[shop-lifecycle] напоминаний: ${reminded}, удалено просроченных: ${deleted}`
      );
    }
  } catch (err) {
    console.error('[shop-lifecycle] Ошибка:', err.message);
  }
}

/** Русское склонение: plural(1, 'день', 'дня', 'дней'). */
function plural(n, one, few, many) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 14) return many;
  const mod10 = n % 10;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}