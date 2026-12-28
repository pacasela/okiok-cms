/**
 * MAX Bot API helper.
 *
 * MAX uses Russian government (Минцифры) SSL certificates not in the default
 * Node.js trust store. We use https.request with a custom agent for MAX only.
 *
 * Токен бота хранится в site_settings.max_bot_token.
 */

import https from 'node:https';
import pool from './db.js';

const MAX_API = 'https://platform-api2.max.ru';

// Custom agent that accepts Russian government SSL certs — only used for MAX API
const maxAgent = new https.Agent({ rejectUnauthorized: false });

async function getMaxSettings() {
  try {
    const { rows } = await pool.query(
      `SELECT max_bot_token, max_admin_chat_id FROM site_settings WHERE id = 1`
    );
    return {
      token: rows[0]?.max_bot_token || process.env.MAX_BOT_TOKEN || '',
      adminChatId: rows[0]?.max_admin_chat_id || '',
    };
  } catch {
    return { token: '', adminChatId: '' };
  }
}

/**
 * Make a request to MAX API using https module (bypasses TLS cert check).
 */
function maxRequest(method, apiPath, token, body = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(apiPath, MAX_API);
    const headers = { Authorization: token };
    if (body) {
      headers['Content-Type'] = 'application/json';
    }
    const req = https.request(
      url,
      { method, headers, agent: maxAgent },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          resolve({ status: res.statusCode, body: data, ok: res.statusCode >= 200 && res.statusCode < 300 });
        });
      }
    );
    req.on('error', reject);
    req.setTimeout(30000, () => { req.destroy(); reject(new Error('timeout')); });
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

/**
 * Отправить текстовое сообщение в чат MAX.
 * @param {number|string} chatId — ID чата (chat_id) получателя
 */
export async function sendMaxMessage(chatId, text, extra = {}) {
  if (!chatId || !text) return false;
  const { token } = await getMaxSettings();
  if (!token) return false;

  try {
    const body = {
      text: String(text),
      format: 'markdown',
      ...extra,
    };
    // MAX API: chat_id goes as query parameter (works for dialogs and group chats)
    const res = await maxRequest('POST', `/messages?chat_id=${encodeURIComponent(String(chatId))}`, token, body);
    if (!res.ok) {
      console.warn(`[max] Ошибка отправки (${res.status}) chat_id=${chatId}: ${res.body}`);
      return false;
    }
    return true;
  } catch (err) {
    console.warn(`[max] Ошибка отправки: ${err.message}`);
    return false;
  }
}

/**
 * Отправить сообщение с инлайн-клавиатурой.
 */
export async function sendMaxMessageWithButtons(chatId, text, buttons) {
  return sendMaxMessage(chatId, text, {
    attachments: [
      {
        type: 'inline_keyboard',
        payload: { buttons },
      },
    ],
  });
}

/**
 * Ответить на callback-нажатие кнопки.
 */
export async function answerMaxCallback(callbackId, text = '') {
  const { token } = await getMaxSettings();
  if (!token || !callbackId) return false;
  try {
    const body = {};
    if (text) {
      body.message = { text, format: 'markdown' };
    }
    const res = await maxRequest('POST', `/answers?callback_id=${encodeURIComponent(callbackId)}`, token, body);
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Отправить сообщение всем администраторам MAX.
 */
export async function sendMaxToAdmins(text) {
  const { adminChatId } = await getMaxSettings();
  if (!adminChatId) return false;
  return sendMaxMessage(adminChatId, text);
}

/**
 * Получить информацию о боте.
 */
export async function getMaxBotInfo() {
  const { token } = await getMaxSettings();
  if (!token) return null;
  try {
    const res = await maxRequest('GET', '/me', token);
    if (!res.ok) return null;
    return JSON.parse(res.body);
  } catch {
    return null;
  }
}

export default sendMaxMessage;
