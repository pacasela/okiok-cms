/**
 * expiryTimer.js — hourly-вызов SQL-функции expire_user_services() (P0 БД).
 *
 * Функция определена в db/migrations/096_expire_user_services.sql и делает
 * идемпотентную нормализацию: просроченные user_service_orders -> expired,
 * сброс is_urgent/is_highlighted/is_featured/boosted у listings, истечение
 * company_boosts/company_service_orders и отзыв просроченных сессий.
 *
 * Подключение В НОВОМ ФАЙЛЕ НЕ ТРОГАЕТСЯ — app.js правит другой агент.
 * Как подключить (в server/app.js после создания pool/app):
 *
 *   import { startExpiryTimer } from './expiryTimer.js';
 *   ...
 *   const stopExpiryTimer = startExpiryTimer();
 *   // при корректном завершении процесса:
 *   //   stopExpiryTimer();
 *
 * Либо просто: `import './expiryTimer.js';` — модуль сам запустит таймер
 * при импорте (автостарт можно отключить ENV: EXPIRY_TIMER_AUTOSTART=false).
 *
 * Управление через окружение:
 *   EXPIRY_TIMER_INTERVAL_MS  период, по умолчанию 3600000 (1 час)
 *   EXPIRY_TIMER_RUN_NOW      'false' — не выполнять при старте (по умолчанию true)
 *   EXPIRY_TIMER_AUTOSTART    'false' — не запускать при импорте
 */
import pool from './db.js';

const DEFAULT_INTERVAL_MS = 60 * 60 * 1000;
let timer = null;
let running = false;

/** Вызвать функцию один раз. Возвращает её jsonb-результат (или null при ошибке). */
export async function expireNow() {
  if (running) {
    console.warn('[expiry] предыдущий вызов ещё выполняется — пропускаем');
    return null;
  }
  running = true;
  try {
    const { rows } = await pool.query('SELECT public.expire_user_services() AS result');
    const r = rows?.[0]?.result ?? null;
    if (r && Number(r.orders_expired || 0) + Number(r.listing_flags_reset || 0)
        + Number(r.company_boosts_expired || 0) > 0) {
      console.info('[expiry] нормализация выполнена:', JSON.stringify(r));
    }
    return r;
  } catch (err) {
    // Таймер НЕ должен ронять процесс при временном сбое БД.
    console.error('[expiry] expire_user_services() failed:', err?.message || err);
    return null;
  } finally {
    running = false;
  }
}

/**
 * Запустить периодическую проверку.
 * @returns {() => void} функция остановки таймера.
 */
export function startExpiryTimer(options = {}) {
  const intervalMs = Number(options.intervalMs
    ?? process.env.EXPIRY_TIMER_INTERVAL_MS
    ?? DEFAULT_INTERVAL_MS);
  const runNow = options.runNow
    ?? (String(process.env.EXPIRY_TIMER_RUN_NOW ?? 'true').toLowerCase() !== 'false');

  stopExpiryTimer();

  if (runNow) {
    void expireNow();
  }
  timer = setInterval(() => { void expireNow(); }, Number.isFinite(intervalMs) && intervalMs > 0
    ? intervalMs
    : DEFAULT_INTERVAL_MS);
  // Не удерживаем event loop: корректное завершение процесса не блокируется.
  if (typeof timer?.unref === 'function') timer.unref();

  console.info(`[expiry] timer started (every ${intervalMs} ms)`);
  return stopExpiryTimer;
}

export function stopExpiryTimer() {
  if (timer) {
    clearInterval(timer);
    timer = null;
    console.info('[expiry] timer stopped');
  }
}

// Автостарт при импорте; app.js может вызвать startExpiryTimer() сам —
// повторный вызов безопасен (предыдущий интервал сначала останавливается).
if (String(process.env.EXPIRY_TIMER_AUTOSTART ?? 'true').toLowerCase() !== 'false') {
  startExpiryTimer();
}

export default { expireNow, startExpiryTimer, stopExpiryTimer };
