import pool from './db.js';
import cache, { TTL } from './cache.js';

const CACHE_KEY = 'safe_deals_enabled';

/**
 * Возвращает true, если безопасные сделки (escrow) включены в админке.
 * По умолчанию false: при отсутствии строки/ошибке сделки считаются
 * выключенными, и никакие выплаты/возвраты по заказам не проводятся.
 */
export async function isSafeDealsEnabled() {
  const cached = cache.get(CACHE_KEY);
  if (cached !== undefined && cached !== null) return cached === true;
  try {
    const { rows } = await pool.query(
      'SELECT safe_deals_enabled FROM site_settings WHERE id = 1'
    );
    const enabled = rows[0]?.safe_deals_enabled === true;
    cache.set(CACHE_KEY, enabled, TTL.MEDIUM);
    return enabled;
  } catch {
    return false;
  }
}

export function invalidateSafeDealsEnabled() {
  cache.del(CACHE_KEY);
}
