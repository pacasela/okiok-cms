/**
 * SMS delivery module (задел на ЭТАП 11).
 *
 * Никаких реальных ключей и провайдеров не подключено — только каркас.
 * Если провайдер не настроен (sms_provider пуст или неизвестен), функция
 * логирует намерение отправить СМС в консоль (тестовый фолбэк) и
 * возвращает фейковый успешный результат. Это позволяет интегрировать
 * вызовы sendSms() в будущем без риска падения в продакшене.
 *
 * Настройка провайдера производится в админке (Настройки → Интеграции),
 * поле `sms_provider`, и хранится в site_settings.
 */

import pool from './db.js';

/** Прочитать актуальный sms_provider из site_settings. */
async function getSmsProvider() {
  try {
    const { rows } = await pool.query('SELECT sms_provider FROM site_settings WHERE id = 1');
    return rows[0]?.sms_provider || '';
  } catch {
    return '';
  }
}

/**
 * Отправить СМС. Возвращает Promise<{ ok: boolean, test?: boolean }>.
 *
 * @param {string} phone — телефон получателя (в формате 79xxxxxxxxx)
 * @param {string} text — текст сообщения
 */
export async function sendSms(phone, text) {
  if (!phone || !text) {
    return { ok: false, error: 'phone и text обязательны' };
  }

  const provider = await getSmsProvider();

  if (!provider) {
    // Тестовый фолбэк: провайдер не настроен — просто логируем.
    console.log(`[sms:test] Провайдер не настроен. Фейковая отправка на ${phone}: ${text}`);
    return { ok: true, test: true };
  }

  // TODO(Этап 11+): подключить реального провайдера по коду `provider`
  // (например, smsc, sms.ru и т.п.) и ключам из site_settings/env.
  console.log(`[sms:${provider}] Задел: отправка на ${phone}: ${text}`);
  return { ok: true, test: true, provider };
}

export default sendSms;