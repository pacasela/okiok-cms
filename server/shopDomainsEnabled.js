import pool from './db.js';
import cache, { TTL } from './cache.js';

const CACHE_KEY = 'shop_domains_enabled';

/**
 * Возвращает true, если услуга поддоменов магазинов включена в админке.
 * Значение по умолчанию (false при отсутствии строки/ошибки) безопаснее:
 * при любых неполадках услуга считается выключенной и не открывает покупку.
 */
export async function isShopDomainsEnabled() {
  const cached = cache.get(CACHE_KEY);
  if (cached !== undefined && cached !== null) return cached === true;
  try {
    const { rows } = await pool.query(
      'SELECT shop_domains_enabled FROM site_settings WHERE id = 1'
    );
    const enabled = rows[0]?.shop_domains_enabled === true;
    cache.set(CACHE_KEY, enabled, TTL.MEDIUM);
    return enabled;
  } catch {
    return false;
  }
}

export function invalidateShopDomainsEnabled() {
  cache.del(CACHE_KEY);
}
