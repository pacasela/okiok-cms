/**
 * Delivery module (задел на ЭТАП 11).
 *
 * Каркас для интеграции со службами доставки. Реальных ключей нет —
 * только тестовый фолбэк. Если delivery_provider не настроен или неизвестен,
 * создаётся «тестовая» отправка, которая логируется и возвращает
 * тестовый трек-номер.
 *
 * Настройка провайдера производится в админке (Настройки → Интеграции),
 * поле `delivery_provider`, и хранится в site_settings.
 */

import pool from './db.js';

async function getDeliveryProvider() {
  try {
    const { rows } = await pool.query('SELECT delivery_provider FROM site_settings WHERE id = 1');
    return rows[0]?.delivery_provider || '';
  } catch {
    return '';
  }
}

/**
 * Создать отправление доставки. Возвращает
 * Promise<{ ok: boolean, trackNumber?: string, test?: boolean }>.
 *
 * @param {object} params
 * @param {string} params.orderId — идентификатор сделки/заказа
 * @param {string} params.phone — телефон получателя
 * @param {string} params.address — адрес доставки
 * @param {string} params.description — описание груза
 */
export async function createDeliveryShipment({ orderId, phone, address, description }) {
  const provider = await getDeliveryProvider();

  if (!provider) {
    // Тестовый фолбэк: провайдер не настроен.
    const track = `TEST-${Date.now().toString(36).toUpperCase()}`;
    console.log(`[delivery:test] Тестовая доставка заказа ${orderId || ''} (${phone || ''}, ${address || ''}): ${description || ''} — трек ${track}`);
    return { ok: true, trackNumber: track, test: true };
  }

  // TODO(Этап 11+): подключить реального провайдера по коду `provider`
  // (например, cdek, boxberry и т.п.) и ключам из site_settings/env.
  const track = `${provider.toUpperCase()}-${Date.now().toString(36).toUpperCase()}`;
  console.log(`[delivery:${provider}] Задел: создание отправления заказа ${orderId || ''} — трек ${track}`);
  return { ok: true, trackNumber: track, test: true, provider };
}

export default createDeliveryShipment;