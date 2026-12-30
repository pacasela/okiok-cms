/**
 * RuStore Push — отправка уведомлений на устройства Android.
 *
 * Документация: https://www.rustore.ru/help/sdk/push-notifications/send-push-notifications
 *
 * Транспорт:
 *   POST https://vkpns.rustore.ru/v1/projects/{project_id}/messages:send
 *   Authorization: Bearer {service-token}
 *
 * Требования к окружению:
 *   RUSTORE_PUSH_PROJECT_ID — ID проекта Prod (RuStore Console -> Push-уведомления -> Проекты)
 *   RUSTORE_PUSH_TOKEN      — сервисный токен этого же проекта
 *
 * Для debug-сборок у пакета другой applicationId (ru.okiok.mobile.debug)
 * и другая подпись, поэтому консоль требует отдельный проект:
 *   RUSTORE_PUSH_DEBUG_PROJECT_ID
 *   RUSTORE_PUSH_DEBUG_TOKEN
 *   RUSTORE_PUSH_DEBUG=1 — переключает на них всё, включая локальную
 *   разработку. В production эти переменные остаются неиспользованными,
 *   потому что флаг по умолчанию выключен.
 *
 * Без переменных текущего режима модуль молча выключается и не влияет на остальные каналы.
 *
 * РЕЖИМЫ ОТОБРАЖЕНИЯ
 * ------------------
 * RUSTORE_PUSH_MODE = "data" (по умолчанию)
 *   Отправляем только секцию `data`. RuStore SDK не показывает уведомление сам,
 *   приложение строит его в RuStoreMessagingService -> DataNotificationDispatcher.
 *   Так клиент полностью контролирует PendingIntent и deep link работает
 *   гарантированно. Минус: если процесс приложения прибит, уведомление не появится.
 *
 * RUSTORE_PUSH_MODE = "system"
 *   Заполняем секцию `notification`, SDK рисует уведомление сам. Доставка надёжнее,
 *   но deep link с payload'ом теряется — клиент получит только intent action.
 *
 * По умолчанию выбран "data", потому что deep link из push — обязательное
 * требование к приложению.
 */

import pool from './db.js';

const RUSTORE_API_BASE = 'https://vkpns.rustore.ru/v1/projects';

const isDebug = process.env.RUSTORE_PUSH_DEBUG === '1';

// Проекты RuStore. Их два, и они не взаимозаменяемы: RuStore привязывает
// проект к паре «пакет + отпечаток подписи», поэтому debug-сборка
// (ru.okiok.mobile.debug + debug-ключ) токен от prod-проекта не получит, а
// prod-сервер не сможет отправить в debug-токен — ответ 404 NOT_FOUND.
//
// Раньше выбирался один проект на весь процесс флагом RUSTORE_PUSH_DEBUG.
// Этого хватало, пока собиралась только одна версия. С появлением debug,
// который ходит на тот же прод-API, выбор нужно делать по токену: у каждого
// токена в БД хранится, из какого проекта он выдан.
const PROJECTS = {
  prod: {
    id: process.env.RUSTORE_PUSH_PROJECT_ID || '',
    token: process.env.RUSTORE_PUSH_TOKEN || '',
    clickAction: 'ru.okiok.mobile.OPEN',
  },
  debug: {
    id: process.env.RUSTORE_PUSH_DEBUG_PROJECT_ID || '',
    token: process.env.RUSTORE_PUSH_DEBUG_TOKEN || '',
    clickAction: 'ru.okiok.mobile.OPEN',
  },
  // OkiOk Support staff app (separate package and signing key).
  support: {
    id: process.env.RUSTORE_PUSH_SUPPORT_PROJECT_ID || '',
    token: process.env.RUSTORE_PUSH_SUPPORT_TOKEN || '',
    clickAction: 'ru.okiok.okiok_support.OPEN',
  },
};

// Проект по умолчанию для серверного кода и для старых токенов без метки.
const DEFAULT_PROJECT = process.env.RUSTORE_PUSH_DEBUG === '1' ? 'debug' : 'prod';

const MODE = process.env.RUSTORE_PUSH_MODE === 'system' ? 'system' : 'data';

/** Разрешённый проект: неизвестное имя уводится на основной, известный но
 *  не сконфигурированный проект возвращает null (нельзя отправлять его
 *  токены через чужой проект и удалять их по 404). */
function resolveProject(name) {
  if (name && PROJECTS[name]) {
    return PROJECTS[name].id && PROJECTS[name].token ? name : null;
  }
  return DEFAULT_PROJECT;
}

/**
 * Проект, заявленный клиентом, проверяется по факту наличия ключей:
 * приложение присылает ID из BuildConfig, но доверия источнику нет —
 * неизвестное или пустое значение становится основным проектом.
 */
export function knownPushProject(id) {
  if (typeof id !== 'string' || !id.trim()) return DEFAULT_PROJECT;
  const match = Object.entries(PROJECTS).find(
    ([, p]) => p.id && p.token && p.id === id.trim()
  );
  return match ? match[0] : DEFAULT_PROJECT;
}

export const rustorePushConfigured = Object.values(PROJECTS).some(
  (project) => project.id && project.token
);

/** Каналы уведомлений на стороне клиента (push/NotificationChannels.kt). */
const CHANNEL_BY_TYPE = {
  message: 'messages',
  support: 'messages',
  moderation: 'moderation',
  review: 'moderation',
  complaint: 'moderation',
  info: 'promo',
  birthday: 'promo',
  new_registration: 'promo',
  new_company: 'promo',
};

/** Intent action per application, declared in its AndroidManifest.xml. */
// (kept per project: Support has its own package and action)

if (rustorePushConfigured) {
  const ready = Object.entries(PROJECTS)
    .filter(([, p]) => p.id && p.token)
    .map(([name, p]) => `${name}=${p.id.slice(0, 8)}…`);
  console.log(`[rustore] RuStore Push включён (mode ${MODE}, проекты: ${ready.join(', ')}, по умолчанию ${DEFAULT_PROJECT})`);
} else {
  console.log(
    '[rustore] RUSTORE_PUSH_PROJECT_ID / RUSTORE_PUSH_TOKEN не заданы — push через RuStore отключён'
  );
}

function channelFor(type) {
  return CHANNEL_BY_TYPE[type] || 'messages';
}

/**
 * Отправляет одно уведомление на один токен.
 * Возвращает 'sent' | 'invalid' | 'skipped' | 'failed'.
 */
async function sendToToken(token, title, body, data, projectName = DEFAULT_PROJECT) {
  const channelId = channelFor(data.type);
  const resolvedName = resolveProject(projectName);
  const clickAction =
    (resolvedName && PROJECTS[resolvedName].clickAction) || 'ru.okiok.mobile.OPEN';

  if (MODE === 'data') {
    // Отправляем только data: RuStore SDK не отрисует уведомление сам,
    // приложение построит его в RuStoreMessagingService со своим
    // PendingIntent — так deep link работает гарантированно.
    // title/body обязаны быть в data, иначе уведомление будет пустым.
    return postMessage(
      {
        message: {
          token,
          data: {
            type: String(data.type || 'info'),
            link: String(data.link || ''),
            title,
            body,
          },
          android: { ttl: '604800s' },
        },
      },
      token,
      projectName,
    );
  }

  // Системный режим: SDK рисует уведомление сам. Надёжнее по доставке,
  // но payload с deep link теряется — клиент получит только intent action.
  return postMessage(
    {
      message: {
        token,
        notification: { title, body },
        android: {
          ttl: '604800s',
          notification: {
            channel_id: channelId,
            click_action: clickAction,
            // 0 — click_action используется как intent action; подтверждение
            // домена через assetlinks.json при этом не требуется.
            click_action_type: 0,
          },
        },
        data: toDataPayload(data),
      },
    },
    token,
    projectName,
  );
}

/** Собирает data-секцию для системного режима. */
function toDataPayload(data) {
  return {
    type: String(data.type || 'info'),
    link: String(data.link || ''),
  };
}

async function postMessage(payload, token, projectName = DEFAULT_PROJECT) {
  const resolvedName = resolveProject(projectName);
  if (!resolvedName) return 'skipped';
  const project = PROJECTS[resolvedName];
  try {
    const res = await fetch(`${RUSTORE_API_BASE}/${project.id}/messages:send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${project.token}`,
      },
      body: JSON.stringify(payload),
    });

    if (res.ok) return 'sent';

    const bodyText = await res.text().catch(() => '');
    let status = '';
    try {
      status = JSON.parse(bodyText)?.error?.status || '';
    } catch {
      /* тело может быть не JSON */
    }

    // 404 NOT_FOUND — токен больше невалиден (переустановка RuStore, сброс приложения).
    // Его нужно удалить, иначе он будет висеть и ломать батчинг.
    if (res.status === 404 || status === 'NOT_FOUND') {
      console.warn('[rustore] токен недействителен, будет удалён:', token.slice(0, 12) + '…');
      return 'invalid';
    }

    console.error('[rustore] отправка не удалась:', res.status, status, bodyText.slice(0, 200));
    return 'failed';
  } catch (err) {
    console.error('[rustore] сетевая ошибка:', err.message);
    return 'failed';
  }
}

/** Настроены ли ключи RuStore-проекта Support-приложения на сервере. */
export function isSupportPushConfigured() {
  return Boolean(PROJECTS.support.id && PROJECTS.support.token);
}

/**
 * Установлено ли у пользователя Support-приложение (по зарегистрированному
 * push-токену проекта support). Используется, чтобы не дублировать
 * админские/модераторские уведомления в основном приложении.
 */
export async function userHasSupportPush(userId) {
  if (!isSupportPushConfigured()) return false;
  try {
    const { rows } = await pool.query(
      `SELECT 1 FROM push_tokens
        WHERE user_id = $1 AND project = 'support' AND platform IN ('android', 'rustore')
        LIMIT 1`,
      [userId],
    );
    return rows.length > 0;
  } catch {
    return false;
  }
}

/**
 * Выбирает токены RuStore для доставки.
 *
 * Для админских/модераторских уведомлений (`preferSupport: true`) при
 * установленном Support-приложении (у пользователя есть токен проекта
 * `support`) push идёт только в Support, чтобы не дублироваться в основном
 * приложении. Если Support-проект не настроен на сервере или support-токена
 * нет — падаем обратно на все токены (уведомление не теряется).
 */
export function pickRuStoreTokensForDelivery(tokens, { preferSupport = false, supportConfigured = false } = {}) {
  const list = Array.isArray(tokens) ? tokens : [];
  if (!preferSupport || !supportConfigured) return list;
  const support = list.filter((t) => t && t.project === 'support');
  return support.length ? support : list;
}

/**
 * Рассылает уведомление всем устройствам пользователя.
 *
 * Токены RuStore отличаются от Expo/FCM: Expo-токены имеют вид
 * `ExponentPushToken[...]` / `ExpoPushToken[...]`, у RuStore — непрозрачная строка.
 * Разделяем по этому признаку, чтобы FCM-токены ушли в Expo, а остальные — в RuStore.
 *
 * @param {string} userId
 * @param {string} title
 * @param {string} body
 * @param {{type?: string, link?: string}} data
 * @param {(token: string) => Promise<void>} onInvalid удаление протухшего токена
 * @param {{preferSupport?: boolean}} [options] preferSupport — staff-уведомление:
 *        при наличии Support-приложения слать push только в него.
 */
export async function sendRuStorePush(userId, title, body, data = {}, onInvalid = null, options = {}) {
  if (!rustorePushConfigured) return;

  try {
    const { rows: tokens } = await pool.query(
      `SELECT token, project FROM push_tokens WHERE user_id = $1 AND platform IN ('android', 'rustore')`,
      [userId],
    );
    if (!tokens.length) return;

    const isExpoToken = (t) =>
      typeof t === 'string' && (t.startsWith('ExponentPushToken[') || t.startsWith('ExpoPushToken['));

    // Строка целиком, а не только токен: у каждого свой проект, и prod-ключи
    // нельзя применять к debug-токену — RuStore ответит 404.
    const rustoreTokens = tokens.filter((t) => t.token && !isExpoToken(t.token));
    if (!rustoreTokens.length) return;

    const selected = pickRuStoreTokensForDelivery(rustoreTokens, {
      preferSupport: options?.preferSupport === true,
      supportConfigured: isSupportPushConfigured(),
    });
    if (options?.preferSupport === true && selected.length !== rustoreTokens.length) {
      console.log(
        `[rustore] staff push только в Support (${selected.length}/${rustoreTokens.length}) для пользователя ${userId}`,
      );
    }

    const results = await Promise.all(
      selected.map((t) => sendToToken(t.token, title, body, data, t.project)),
    );

    const sent = results.filter((r) => r === 'sent').length;
    if (sent) {
      console.log(`[rustore] отправлено ${sent}/${selected.length} устройствам пользователя ${userId}: "${title}"`);
    }

    if (onInvalid) {
      const dead = selected.filter((_, i) => results[i] === 'invalid');
      for (const token of dead) {
        await onInvalid(token).catch(() => {});
      }
    }
  } catch (err) {
    console.error('[rustore] sendRuStorePush error:', err.message);
  }
}

/** Удаление токена устройства — используется при logout и для протухших токенов. */
export async function deleteRuStoreToken(token) {
  if (!token) return;
  try {
    await pool.query(`DELETE FROM push_tokens WHERE token = $1`, [token]);
  } catch (err) {
    console.error('[rustore] не удалось удалить токен:', err.message);
  }
}