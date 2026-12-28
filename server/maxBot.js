/**
 * MAX Bot (VK MAX) — Long Polling + Inline Keyboard.
 *
 * Handles MAX Bot API updates:
 *   - bot_started: greeting + inline buttons
 *   - message_created: text commands
 *   - message_callback: inline button presses
 *
 * Bot commands via inline buttons:
 *   Привязать аккаунт / Отвязать / Статус
 *   Каталог / Мои объявления / Настройки
 *   Опубликовать объявление
 */

import pool from './db.js';
import https from 'node:https';
import crypto from 'node:crypto';
import { sendMaxMessageWithButtons, answerMaxCallback, getMaxBotInfo } from './max.js';
import { uniqueSlug } from './utils/slugify.js';

const MAX_API = 'https://platform-api2.max.ru';
const maxAgent = new https.Agent({ rejectUnauthorized: false });

const MASCOT = '🐨';
const BRAND = 'Окик';

// Bot state (same pattern as telegramBot.js)
let botState = {
  running: false,
  tokenSet: false,
  lastError: '',
  startedAt: null,
  stoppedAt: null,
};

let pollingActive = false;
let pollingController = null;
let pollingMarker = null;

// Link codes: temporary, 6 chars, 15 min TTL
const linkCodes = new Map();
const LINK_CODE_TTL_MS = 15 * 60 * 1000;

// Dedup: seen update timestamps
const seenUpdates = new Set();
const SEEN_LIMIT = 2000;

// Publish flow state: chatId -> { step, title, description, categoryId, phone, price }
const publishFlows = new Map();
const PUBLISH_FLOW_TTL_MS = 30 * 60 * 1000;

function genCode() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let out = '';
  // Код привязки аккаунта — одноразовый секрет, Math.random для него не годится.
  for (let i = 0; i < 6; i++) {
    out += alphabet[crypto.randomInt(alphabet.length)];
  }
  return out;
}

function rememberUpdate(ts) {
  seenUpdates.add(ts);
  if (seenUpdates.size > SEEN_LIMIT) {
    const it = seenUpdates.values().next();
    seenUpdates.delete(it.value);
  }
}

/** Read bot settings from site_settings. */
async function getBotSettings() {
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

/** Find profile by max_user_id. */
async function findProfileByMaxId(maxUserId) {
  const { rows } = await pool.query(
    `SELECT p.id, p.name, p.email, p.role, ma.max_chat_id, ma.max_username
     FROM max_accounts ma
     JOIN profiles p ON p.id = ma.profile_id
     WHERE ma.max_user_id = $1`,
    [maxUserId]
  );
  return rows[0] || null;
}

/** Link MAX account to profile. */
async function linkMaxAccount({ profileId, maxUserId, username, firstName, chatId }) {
  await pool.query(
    `INSERT INTO max_accounts
       (profile_id, max_user_id, max_username, max_first_name, max_chat_id, is_primary)
     VALUES ($1, $2, $3, $4, $5, true)
     ON CONFLICT (max_user_id) DO UPDATE SET
       profile_id = EXCLUDED.profile_id,
       max_username = EXCLUDED.max_username,
       max_first_name = EXCLUDED.max_first_name,
       max_chat_id = EXCLUDED.max_chat_id,
       is_primary = true,
       updated_at = now()`,
    [profileId, maxUserId, username, firstName, String(chatId)]
  );
  await pool.query(
    `INSERT INTO notification_settings (user_id, max_enabled, max_chat_id)
     VALUES ($1, true, $2)
     ON CONFLICT (user_id) DO UPDATE SET
       max_enabled = true,
       max_chat_id = EXCLUDED.max_chat_id,
       updated_at = now()`,
    [profileId, String(chatId)]
  );
}

/** Unlink MAX account. */
async function unlinkMaxAccount(maxUserId) {
  await pool.query(`DELETE FROM max_accounts WHERE max_user_id = $1`, [maxUserId]);
}

/** Get categories for catalog display. */
async function getCategories() {
  try {
    const { rows } = await pool.query(
      `SELECT id, name, slug FROM categories WHERE parent_id IS NULL ORDER BY name LIMIT 10`
    );
    return rows;
  } catch {
    return [];
  }
}

/** Get user's listings count. */
async function getUserListingsCount(profileId) {
  try {
    const { rows } = await pool.query(
      `SELECT COUNT(*)::int as count FROM listings WHERE profile_id = $1`,
      [profileId]
    );
    return rows[0]?.count || 0;
  } catch {
    return 0;
  }
}

// ============================================================
// Text builders
// ============================================================

function mainMenuButtons(profile) {
  const rows = [
    [
      { type: 'callback', text: '🔍 Каталог', payload: 'catalog' },
      { type: 'callback', text: '📋 Мои объявления', payload: 'my_listings' },
    ],
    [
      { type: 'callback', text: '📢 Опубликовать', payload: 'publish' },
      { type: 'callback', text: '⚙ Настройки', payload: 'settings' },
    ],
  ];
  if (profile) {
    rows.push([
      { type: 'callback', text: '🔗 Статус привязки', payload: 'status' },
      { type: 'callback', text: '❌ Отвязать аккаунт', payload: 'unlink_confirm' },
    ]);
  } else {
    rows.push([
      { type: 'callback', text: '🔗 Привязать аккаунт', payload: 'link_start' },
    ]);
  }
  rows.push([
    { type: 'link', text: '🌐 Открыть сайт', url: 'https://okiok.ru' },
  ]);
  return rows;
}

function helloText() {
  return (
    `${MASCOT} Привет! 👋 Я — *${BRAND}* — ваш дружелюбный помощник в MAX!\n\n` +
    `Могу помочь с каталогом, объявлениями и уведомлениями.\n` +
    `Выбирай кнопку снизу и давай общаться! 😊`
  );
}

function statusText(profile) {
  if (!profile) {
    return (
      `${MASCOT} Ой, вы пока не привязаны 😕\n\n` +
      `Но это легко исправить! Нажмите «Привязать аккаунт» и всё получится!`
    );
  }
  return (
    `${MASCOT} Вот как у вас дела!\n\n` +
    `👤 *${profile.name || profile.email || 'пользователь'}*\n` +
    `📧 ${profile.email || '—'}\n` +
    `🏷 ${profile.role}\n\n` +
    `Уведомления включены — я сообщу обо всём важном! 🎉`
  );
}

function settingsHelpText() {
  return (
    `${MASCOT} Настройками удобнее управлять прямо на сайте:\n` +
    `https://okiok.ru — зайдите в личный кабинет.\n\n` +
    `Там можно включить уведомления о заказах, сообщениях, отзывах и многом другом! ⚙`
  );
}

// ============================================================
// Callback handlers
// ============================================================

async function handleCallback(callbackId, callbackData, userId, chatId) {
  const profile = await findProfileByMaxId(userId);

  // Acknowledge the callback first
  await answerMaxCallback(callbackId);

  const [action, ...params] = (callbackData || '').split(':');

  switch (action) {
    case 'link_start': {
      const code = genCode();
      linkCodes.set(code, { profileId: null, expiresAt: Date.now() + LINK_CODE_TTL_MS });
      await sendMaxMessageWithButtons(
        chatId,
        `${MASCOT} Вот ваш код привязки:\n\n*${code}*\n\n` +
        `Откройте ${BRAND} в браузере → личный кабинет → настройки MAX и введите этот код.\n` +
        `Код живёт 15 минут, не тормозите! 😉`,
        [[
          { type: 'callback', text: '◀ Назад', payload: 'back' },
          { type: 'link', text: '🌐 Открыть сайт', url: 'https://okiok.ru' },
        ]]
      );
      break;
    }

    case 'link': {
      const code = params[0];
      if (!code) {
        await sendMaxMessageWithButtons(chatId, `${MASCOT} Используйте: Привязать аккаунт`, mainMenuButtons(profile));
        break;
      }
      const entry = linkCodes.get(code.toUpperCase().trim());
      if (!entry || entry.expiresAt < Date.now()) {
        linkCodes.delete(code.toUpperCase().trim());
        await sendMaxMessageWithButtons(chatId, `${MASCOT} Хм, код не подходит или уже истёк 😕`, mainMenuButtons(profile));
        break;
      }
      // For MAX, we link by max_user_id directly
      await sendMaxMessageWithButtons(
        chatId,
        `ℹ Для привязки откройте сайт и введите код в настройках MAX.\n\nИли нажмите «Привязать аккаунт» в меню.`,
        mainMenuButtons(profile)
      );
      break;
    }

    case 'status': {
      await sendMaxMessageWithButtons(chatId, statusText(profile), mainMenuButtons(profile));
      break;
    }

    case 'unlink_confirm': {
      if (!profile) {
        await sendMaxMessageWithButtons(chatId, `${MASCOT} Так вас и нет в привязке 😄`, mainMenuButtons(profile));
        break;
      }
      await sendMaxMessageWithButtons(
        chatId,
        `🤔 Вы уверены? Могу отвязать аккаунт, но уведомления пропадут.`,
        [
          [
            { type: 'callback', text: '✅ Да, отвязать', payload: 'unlink' },
            { type: 'callback', text: '◀ Нет, оставить', payload: 'back' },
          ],
        ]
      );
      break;
    }

    case 'unlink': {
      if (!profile) {
        await sendMaxMessageWithButtons(chatId, `❌ Вы не привязаны.`, mainMenuButtons(null));
        break;
      }
      await unlinkMaxAccount(userId);
      await sendMaxMessageWithButtons(chatId, `${MASCOT} Готово! Аккаунт отвязан. Если захотите вернуться — я всегда тут! 😊`, mainMenuButtons(null));
      break;
    }

    case 'catalog': {
      const cats = await getCategories();
      const buttons = [];
      for (const c of cats) {
        buttons.push([
          { type: 'link', text: c.name, url: `https://okiok.ru/category/${c.slug}` },
        ]);
      }
      buttons.push([{ type: 'callback', text: '◀ Назад', payload: 'back' }]);
      await sendMaxMessageWithButtons(chatId, `${MASCOT} Вот наши категории! Выбирайте:`, buttons);
      break;
    }

    case 'my_listings': {
      if (!profile) {
        await sendMaxMessageWithButtons(
          chatId,
          `${MASCOT} Сначала привяжите аккаунт, тогда покажу ваши объявления!`,
          mainMenuButtons(null)
        );
        break;
      }
      const count = await getUserListingsCount(profile.id);
      await sendMaxMessageWithButtons(
        chatId,
        `${MASCOT} Ваши объявления: *${count}*\n\nОткройте на сайте для управления.`,
        [
          [
            { type: 'link', text: '📋 Мои объявления', url: 'https://okiok.ru/dashboard' },
            { type: 'callback', text: '◀ Назад', payload: 'back' },
          ],
        ]
      );
      break;
    }

    case 'settings': {
      await sendMaxMessageWithButtons(chatId, settingsHelpText(), mainMenuButtons(profile));
      break;
    }

    case 'back': {
      await sendMaxMessageWithButtons(chatId, helloText(), mainMenuButtons(profile));
      break;
    }

    // ---- Publish flow ----
    case 'publish': {
      if (!profile) {
        await sendMaxMessageWithButtons(
          chatId,
          `${MASCOT} Ой, для публикации нужно привязать аккаунт!\nЭто быстро и просто.`,
          mainMenuButtons(null)
        );
        break;
      }
      publishFlows.set(chatId, { step: 'title', profileId: profile.id, createdAt: Date.now() });
      await sendMaxMessageWithButtons(
        chatId,
        `${MASCOT} *Давай создадим объявление!* 📝\n\nШаг 1: Как называется? (Введите название):`,
        [[{ type: 'callback', text: '❌ Отмена', payload: 'cancel_publish' }]]
      );
      break;
    }

    case 'cancel_publish': {
      publishFlows.delete(chatId);
      await sendMaxMessageWithButtons(chatId, `${MASCOT} Ладно, публикация отменена. Возвращаемся! 😊`, mainMenuButtons(profile));
      break;
    }

    case 'publish_cat': {
      const flow = publishFlows.get(chatId);
      if (!flow) return;
      const catSlug = params[0];
      const { rows } = await pool.query(`SELECT id FROM categories WHERE slug = $1`, [catSlug]);
      flow.categoryId = rows[0]?.id || null;
      flow.step = 'description';
      await sendMaxMessageWithButtons(
        chatId,
        `Шаг 3: Введите *описание* объявления:`,
        [[{ type: 'callback', text: '❌ Отмена', payload: 'cancel_publish' }]]
      );
      break;
    }

    case 'publish_price': {
      const flow = publishFlows.get(chatId);
      if (!flow) return;
      flow.step = 'category';
      flow.price = params[0] === 'skip' ? null : params[0];
      const { rows: cats } = await pool.query(
        `SELECT name, slug FROM categories WHERE parent_id IS NULL ORDER BY name LIMIT 8`
      );
      const catButtons = cats.map((c) => [
        { type: 'callback', text: c.name, payload: `publish_cat:${c.slug}` },
      ]);
      catButtons.push([
        { type: 'callback', text: 'Пропустить', payload: 'publish_cat:skip' },
        { type: 'callback', text: '❌ Отмена', payload: 'cancel_publish' },
      ]);
      await sendMaxMessageWithButtons(chatId, `Шаг 3: Выберите категорию (можно пропустить):`, catButtons);
      break;
    }

    case 'publish_confirm': {
      const flow = publishFlows.get(chatId);
      if (!flow) return;
      try {
        if (!flow.title || !String(flow.title).trim()) throw new Error('Не указано название');
        const price = flow.price == null || flow.price === '' ? 0 : Number(flow.price);
        if (!Number.isFinite(price) || price < 0) throw new Error('Некорректная цена');
        // Как в приложении и вебе: создаём ЧЕРНОВИК. Категорию, параметры,
        // фото и город пользователь завершает в редакторе, поэтому модерация
        // и лимиты не обходятся.
        const slug = await uniqueSlug(pool, 'listings', flow.title);
        const { rows } = await pool.query(
          `INSERT INTO listings
             (title, slug, description, price, user_id, category_id, status, type)
           VALUES ($1, $2, $3, $4, $5, $6, 'draft', 'regular')
           RETURNING id, slug`,
          [
            String(flow.title).trim().slice(0, 200),
            slug,
            String(flow.description || '').slice(0, 10000),
            price,
            flow.profileId,
            flow.categoryId || null,
          ]
        );
        publishFlows.delete(chatId);
        const site = (process.env.PUBLIC_SITE_URL || '').replace(/\/+$/, '');
        const editUrl = `${site}/edit/${rows[0]?.id}`;
        await sendMaxMessageWithButtons(
          chatId,
          `${MASCOT} Черновик *«${flow.title}»* создан. ✅\n\nОсталось выбрать фото, город и параметры — откройте редактор и завершите публикацию.`,
          [
            [
              { type: 'link', text: '📝 Открыть черновик', url: editUrl },
              { type: 'callback', text: '◀ В меню', payload: 'back' },
            ],
          ]
        );
      } catch (err) {
        console.error('[max-bot] publish error:', err.message);
        publishFlows.delete(chatId);
        await sendMaxMessageWithButtons(chatId, `${MASCOT} Ой, что-то пошло не так 😞 Попробуйте ещё раз!`, mainMenuButtons(profile));
      }
      break;
    }

    default:
      await sendMaxMessageWithButtons(chatId, `${MASCOT} Хм, не совсем понял 😅\nПопробуйте выбрать действие из меню!`, mainMenuButtons(profile));
  }
}

// ============================================================
// Message handling
// ============================================================

async function handleMaxMessage(update) {
  try {
    const ts = update.timestamp;
    if (ts) {
      if (seenUpdates.has(ts)) return;
      rememberUpdate(ts);
    }

    const eventType = update.update_type;
    const msg = update.message;
    const senderId = msg?.sender?.user_id ?? update.user?.user_id ?? update.callback?.user?.user_id;
    const recipientChatId = msg?.recipient?.chat_id ?? msg?.recipient?.user_id ?? update.chat_id;
    console.log(
      `[max-bot] update: type=${eventType} chat_id=${recipientChatId} user=${senderId} text=${String(msg?.body?.text ?? '').slice(0, 40)}`
    );

    // bot_started — user started conversation
    if (eventType === 'bot_started' || eventType === 'bot_added') {
      const userId = update.user?.user_id;
      const chatId = update.chat_id;
      if (!userId || !chatId) return;

      // Auto-link if code was pre-generated
      const code = update.payload;
      if (code) {
        const entry = linkCodes.get(String(code).toUpperCase().trim());
        if (entry && entry.expiresAt >= Date.now()) {
          try {
            await linkMaxAccount({
              profileId: entry.profileId,
              maxUserId: userId,
              username: update.user?.username || null,
              firstName: update.user?.name || null,
              chatId,
            });
            linkCodes.delete(String(code).toUpperCase().trim());
            const profile = await findProfileByMaxId(userId);
            await sendMaxMessageWithButtons(chatId, `${MASCOT} Всё готово! Аккаунт привязан! 🎉🎉🎉\n\nТеперь я буду держать вас в курсе!`, mainMenuButtons(profile));
            return;
          } catch (e) {
            console.error('[max-bot] auto-link error:', e.message);
          }
        }
      }

      const profile = await findProfileByMaxId(userId);
      await sendMaxMessageWithButtons(chatId, helloText(), mainMenuButtons(profile));
      return;
    }

    // message_callback — button press
    if (eventType === 'message_callback') {
      const callbackId = update.callback?.callback_id;
      const callbackData = update.callback?.payload;
      const userId = update.callback?.user?.user_id ?? update.message?.sender?.user_id ?? update.user?.user_id;
      const chatId = update.message?.recipient?.chat_id ?? update.message?.recipient?.user_id ?? update.chat_id;
      if (!callbackId || !userId || !chatId) return;
      await handleCallback(callbackId, callbackData, userId, chatId);
      return;
    }

    // message_created — text message
    if (eventType === 'message_created') {
      const message = update.message;
      if (!message) return;

      const sender = message.sender;
      const recipient = message.recipient;
      // В диалогах MAX у recipient может быть только user_id (chat_id может отсутствовать).
      const recipientChatId = recipient?.chat_id ?? recipient?.user_id;
      if (!sender?.user_id || !recipientChatId) return;

      // Skip bot's own messages
      if (sender.is_bot) return;

      const userId = sender.user_id;
      const chatId = recipientChatId;
      const text = (message.body?.text || '').trim();

      // Handle publish flow state
      const flow = publishFlows.get(chatId);
      if (flow && !text.startsWith('/')) {
        if (flow.step === 'title' && text) {
          flow.title = text.slice(0, 200);
          flow.step = 'price';
          const { rows: cats } = await pool.query(
            `SELECT name, slug FROM categories WHERE parent_id IS NULL ORDER BY name LIMIT 8`
          );
          const catButtons = cats.map((c) => [
            { type: 'callback', text: c.name, payload: `publish_cat:${c.slug}` },
          ]);
          catButtons.push([{ type: 'callback', text: '❌ Отмена', payload: 'cancel_publish' }]);
          await sendMaxMessageWithButtons(
            chatId,
            `Шаг 2: Введите *цену* (число, напр. 1500):`,
            [
              [
                { type: 'callback', text: 'Пропустить', payload: 'publish_price:skip' },
                { type: 'callback', text: '❌ Отмена', payload: 'cancel_publish' },
              ],
            ]
          );
          return;
        }
        if (flow.step === 'price') {
          flow.price = text === 'Пропустить' ? null : text.replace(/[^\d.,]/g, '').replace(',', '.');
          flow.step = 'category';
          const { rows: cats } = await pool.query(
            `SELECT name, slug FROM categories WHERE parent_id IS NULL ORDER BY name LIMIT 8`
          );
          const catButtons = cats.map((c) => [
            { type: 'callback', text: c.name, payload: `publish_cat:${c.slug}` },
          ]);
          catButtons.push([{ type: 'callback', text: '❌ Отмена', payload: 'cancel_publish' }]);
          await sendMaxMessageWithButtons(chatId, `Шаг 3: Выберите категорию:`, catButtons);
          return;
        }
        if (flow.step === 'description') {
          flow.description = text.slice(0, 5000);
          // Show summary
          const catName = flow.categoryId
            ? (await pool.query(`SELECT name FROM categories WHERE id = $1`, [flow.categoryId])).rows[0]?.name || '—'
            : '—';
          await sendMaxMessageWithButtons(
            chatId,
            `${MASCOT} *Проверьте объявление:*\n\n` +
            `📝 *${flow.title}*\n` +
            `💰 ${flow.price || '—'}\n` +
            `📂 ${catName}\n` +
            `📄 ${(flow.description || '').slice(0, 200)}${(flow.description || '').length > 200 ? '...' : ''}`,
            [
              [
                { type: 'callback', text: '✅ Опубликовать', payload: 'publish_confirm' },
                { type: 'callback', text: '❌ Отмена', payload: 'cancel_publish' },
              ],
            ]
          );
          flow.step = 'done';
          return;
        }
      }

      // Handle text commands
      if (!text.startsWith('/')) {
        const profile = await findProfileByMaxId(userId);
        await sendMaxMessageWithButtons(
          chatId,
          `${MASCOT} Хм, я пока понимаю только кнопки 😅\nВоспользуйтесь меню снизу!`,
          mainMenuButtons(profile)
        );
        return;
      }

      const command = text.split(/\s+/)[0].toLowerCase();
      const profile = await findProfileByMaxId(userId);

      switch (command) {
        case '/start': {
          await sendMaxMessageWithButtons(chatId, helloText(), mainMenuButtons(profile));
          break;
        }
        case '/status': {
          await sendMaxMessageWithButtons(chatId, statusText(profile), mainMenuButtons(profile));
          break;
        }
        case '/settings': {
          await sendMaxMessageWithButtons(chatId, settingsHelpText(), mainMenuButtons(profile));
          break;
        }
        default: {
          await sendMaxMessageWithButtons(chatId, helloText(), mainMenuButtons(profile));
        }
      }
    }
  } catch (err) {
    console.error('[max-bot] Ошибка обработки обновления:', err.message);
  }
}

// ============================================================
// Long Polling
// ============================================================

async function getMaxToken() {
  const { token } = await getBotSettings();
  return token;
}

/** Make a GET request to MAX API using https (TLS bypass for Russian gov certs). */
function maxGet(apiPath, token) {
  return new Promise((resolve, reject) => {
    const url = new URL(apiPath, MAX_API);
    const req = https.request(
      url,
      { method: 'GET', headers: { Authorization: token }, agent: maxAgent },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            return reject(new Error(`MAX API ${res.statusCode}: ${data.slice(0, 200)}`));
          }
          try { resolve(JSON.parse(data)); }
          catch (e) { reject(new Error(`JSON parse: ${e.message}`)); }
        });
      }
    );
    req.on('error', reject);
    req.setTimeout(65000, () => { req.destroy(); reject(new Error('timeout')); });
    req.end();
  });
}

async function runPollingLoop(token) {
  console.log('[max-bot] Запуск Long Polling...');
  while (pollingActive) {
    try {
      let urlPath = '/updates?limit=100&timeout=30&types=bot_started,message_created,message_callback';
      if (pollingMarker != null) {
        urlPath += `&marker=${pollingMarker}`;
      }
      const data = await maxGet(urlPath, token);
      const updates = data?.updates || [];
      if (data?.marker != null) {
        pollingMarker = data.marker;
      }
      for (const u of updates) {
        await handleMaxMessage(u);
      }
      if (updates.length === 0) await sleep(1000);
    } catch (err) {
      console.error('[max-bot] polling ошибка:', err.message);
      await sleep(5000);
    }
  }
  console.log('[max-bot] polling остановлен');
}

function stopPollingInternal() {
  pollingActive = false;
  pollingController = null;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// ============================================================
// Public API
// ============================================================

export async function initMaxBot() {
  const { token } = await getBotSettings();
  if (token) {
    const result = await startMaxBot();
    if (!result.ok) {
      console.error('[max-bot] init failed:', result.error);
    }
  } else {
    botState.running = false;
    botState.tokenSet = false;
    botState.lastError = '';
    console.log('[max-bot] Токен не задан — бот не запускается.');
  }
}

export async function startMaxBot() {
  const { token } = await getBotSettings();
  botState.tokenSet = Boolean(token);
  if (!token) {
    botState.running = false;
    botState.lastError = 'Токен MAX бота не задан в site_settings.max_bot_token';
    return { ok: false, error: botState.lastError };
  }

  stopPollingInternal();

  try {
    pollingActive = true;
    pollingMarker = null;
    pollingController = runPollingLoop(token);
    pollingController.catch((err) => {
      console.error('[max-bot] polling loop error:', err.message);
      botState.running = false;
      botState.lastError = err.message;
      pollingActive = false;
    });

    botState.running = true;
    botState.lastError = '';
    botState.startedAt = new Date().toISOString();
    botState.stoppedAt = null;
    return { ok: true };
  } catch (err) {
    botState.running = false;
    botState.lastError = err.message;
    return { ok: false, error: err.message };
  }
}

export async function stopMaxBot() {
  stopPollingInternal();
  botState.running = false;
  botState.stoppedAt = new Date().toISOString();
  botState.lastError = '';
  return { ok: true };
}

export async function getMaxBotStatus() {
  const { token, adminChatId } = await getBotSettings();
  return {
    running: botState.running,
    tokenSet: Boolean(token),
    adminChatId: Boolean(adminChatId),
    lastError: botState.lastError,
    startedAt: botState.startedAt,
    stoppedAt: botState.stoppedAt,
  };
}

export function createMaxLinkCode(profileId) {
  const code = genCode();
  linkCodes.set(code, { profileId, expiresAt: Date.now() + LINK_CODE_TTL_MS });
  return code;
}

export default { initMaxBot, startMaxBot, stopMaxBot, getMaxBotStatus, createMaxLinkCode };
export { handleMaxMessage };
