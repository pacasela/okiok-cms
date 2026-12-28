/**
 * Клиент GigaChat от Сбера (серверный — креды не покидают бэкенд).
 *
 * Схема: пара Client ID:Client Secret кодируется в base64, по ней получаем
 * access token (POST /api/v2/oauth с заголовком RqUID), затем тревим
 * POST {BASE_URL}/chat/completions.
 *
 * SSL: сертификаты Сбера подписаны Russian Trusted Root CA, которого нет
 * в стандартном хранилище Node. Добавляем только этот публичный корневой
 * сертификат (server/russian-trusted-root-ca.pem) к системным корням и
 * продолжаем проверять TLS-цепочку.
 *
 * Переменные окружения: GIGA_AUTH_KEY (готовый base64) либо
 * GIGA_CLIENT_ID/GIGA_CLIENT_SECRET, GIGA_MODEL, GIGA_SCOPE,
 * опционально GIGA_AUTH_URL / GIGA_BASE_URL.
 */
import https from 'node:https';
import tls from 'node:tls';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const here = path.dirname(fileURLToPath(import.meta.url));
let extraCa = '';
try {
  extraCa = fs.readFileSync(path.join(here, 'russian-trusted-root-ca.pem'), 'utf8');
} catch {
  /* сертификата нет — работаем с системными корнями */
}
const GIGA_CA = [...tls.rootCertificates, extraCa].filter(Boolean);

const AUTH_URL = process.env.GIGA_AUTH_URL ?? 'https://ngw.devices.sberbank.ru:9443/api/v2/oauth';
const BASE_URL = process.env.GIGA_BASE_URL ?? 'https://api.giga.chat/v1';
const SCOPE = process.env.GIGA_SCOPE ?? 'GIGACHAT_API_PERS';
const MODEL = process.env.GIGA_MODEL ?? 'GigaChat-2';
/** Запасные модели: если в конфиге указана недоступная — работаем на стабильной. */
const FALLBACK_MODELS = ['GigaChat-2', 'GigaChat-2-Pro', 'GigaChat'].filter((m) => m !== MODEL);

function httpsJson(url, { method, headers, body, timeoutMs = 90_000 }) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      url,
      { method, headers, ca: GIGA_CA, timeout: timeoutMs },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let data = {};
          try {
            data = JSON.parse(raw);
          } catch {
            data = { message: raw.slice(0, 500) };
          }
          data.__status = res.statusCode;
          resolve(data);
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('GigaChat: превышен таймаут запроса')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function isHttpError(data, expected) {
  const status = Number(data?.__status ?? 0);
  if (status === expected) return null;
  return `GigaChat ${status}: ${JSON.stringify(data?.error ?? data?.message ?? data).slice(0, 300)}`;
}

let cached = null;

/** Authorization Key из личного кабинета — уже готовый base64(client_id:client_secret). */
function basicCredentials() {
  const authKey = process.env.GIGA_AUTH_KEY?.trim();
  if (authKey) return authKey;
  const id = process.env.GIGA_CLIENT_ID;
  const secret = process.env.GIGA_CLIENT_SECRET;
  if (!id || !secret) throw new Error('Не заданы GIGA_AUTH_KEY или GIGA_CLIENT_ID / GIGA_CLIENT_SECRET');
  return Buffer.from(`${id}:${secret}`).toString('base64');
}

async function getToken() {
  if (cached && Date.now() < cached.expiresAt) return cached.token;

  const data = await httpsJson(AUTH_URL, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basicCredentials()}`,
      RqUID: randomUUID(),
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: `scope=${SCOPE}`,
    timeoutMs: 20_000,
  });

  const err = isHttpError(data, 200);
  if (err) throw new Error(err);

  const token = String(data.access_token ?? '');
  if (!token) throw new Error('GigaChat: пустой access token');

  // expires_at — unix ms; страховка: обновляем за 2 минуты до конца.
  const exp = Number(data.expires_at ?? 0);
  cached = { token, expiresAt: exp > Date.now() ? exp - 120_000 : Date.now() + 20 * 60 * 1000 };
  return token;
}

/**
 * Один шаг диалога.
 * @param {Array<{role:'system'|'user'|'assistant', content:string}>} messages
 * @returns {Promise<string>} текст ответа модели
 */
export async function gigaChat(messages, opts = {}) {
  async function attempt(model) {
    const token = await getToken();
    const data = await httpsJson(`${BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: opts.temperature ?? 0.8,
        max_tokens: opts.maxTokens ?? 2048,
      }),
      timeoutMs: opts.timeoutMs ?? 20_000,
    });

    const err = isHttpError(data, 200);
    if (err) {
      const status = Number(data.__status ?? 0);
      if (status === 401 || status === 403) {
        cached = null;
        throw new Error('__retry__');
      }
      if (status === 400 || status === 404 || status === 422) {
        throw new Error(`__model__:${model}`);
      }
      throw new Error(err);
    }

    const content = data.choices?.[0]?.message?.content ?? '';
    if (!content) throw new Error('GigaChat: empty response');
    return content;
  }

  let lastError = null;
  for (const model of [MODEL, ...FALLBACK_MODELS]) {
    try {
      try {
        return await attempt(model);
      } catch (e) {
        if (e instanceof Error && e.message === '__retry__') return await attempt(model);
        throw e;
      }
    } catch (e) {
      lastError = e;
      const isModelError = e instanceof Error && e.message.startsWith('__model__:');
      if (!isModelError) throw e;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('GigaChat: недоступная модель');
}

export function gigaEnabled() {
  return Boolean(process.env.GIGA_AUTH_KEY || (process.env.GIGA_CLIENT_ID && process.env.GIGA_CLIENT_SECRET));
}

export const GIGA_MODEL_NAME = MODEL;
