// Minimal HTTP client wrapper around fetch for the board's REST backend.

import type { LegacyAny } from '@/lib/legacyTypes';
import { loadingStart, loadingEnd } from '@/lib/loading';
import { toast } from '@/components/Toast';

// API URL: по умолчанию — относительный путь на тот же origin, что и фронтенд.
// Так на продакшене (https://board.okiok.ru) запросы идут на тот же домен,
// а Nginx/Express проксируют /api на внутренний бэкенд (порт 3021).
const DEFAULT_API_URL = '/api';

/**
 * Returns the base API URL (e.g. "/api").
 * Configurable via VITE_API_URL in .env (например http://localhost:3021/api).
 */
export function getApiUrl(): string {
  const url = import.meta.env.VITE_API_URL as string | undefined;
  if (url && url.trim()) {
    return url.trim().replace(/\/+$/, '');
  }
  return DEFAULT_API_URL;
}

function authHeader(token?: string): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export interface ApiRequestOptions {
  body?: unknown;
  token?: string;
  headers?: Record<string, string>;
  /** Внешний сигнал отмены (например, AbortController в useEffect cleanup). */
  signal?: AbortSignal;
  /** Сколько дополнительных попыток сделать при 429/5xx (по умолчанию 2 для GET). */
  retries?: number;
  /** Показывать пользователю toast при финальной ошибке (по умолчанию да). */
  notifyOnError?: boolean;
}

/** Все отдельные запросы ограничены 15 с, чтобы лоадер не мог «зависнуть». */
const REQUEST_TIMEOUT_MS = 15000;
const MAX_RETRIES = 2;
const MAX_RETRY_DELAY_MS = 30000;
const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);
const IDEMPOTENT_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function abortError(): Error {
  const error = new Error('Request aborted');
  error.name = 'AbortError';
  return error;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

/** Одна попытка fetch со своим таймаутом и поддержкой внешней отмены. */
function fetchOnce(url: string, init: RequestInit, external?: AbortSignal): Promise<Response> {
  const controller = new AbortController();
  const abortFromExternal = () => controller.abort();
  if (external) {
    if (external.aborted) controller.abort();
    else external.addEventListener('abort', abortFromExternal, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  return fetch(url, { ...init, signal: controller.signal }).finally(() => {
    clearTimeout(timer);
    external?.removeEventListener('abort', abortFromExternal);
  });
}

/** Пауза между попытками, прерываемая внешним AbortSignal. */
function wait(ms: number, external?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (external?.aborted) {
      reject(abortError());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      external?.removeEventListener('abort', onAbort);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      external?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    external?.addEventListener('abort', onAbort, { once: true });
  });
}

function retryAfterMs(response: Response, attempt: number): number {
  const raw = response.headers.get('Retry-After');
  if (raw) {
    const seconds = Number(raw.trim());
    if (Number.isFinite(seconds)) {
      return Math.min(Math.max(seconds * 1000, 0), MAX_RETRY_DELAY_MS);
    }
    const date = Date.parse(raw);
    if (!Number.isNaN(date)) {
      return Math.min(Math.max(date - Date.now(), 0), MAX_RETRY_DELAY_MS);
    }
  }
  // Exponential backoff с небольшой случайной добавкой, чтобы не синхронизировать
  // ретраи всех вкладок/запросов в один момент.
  return Math.min(300 * 2 ** attempt + Math.floor(Math.random() * 150), MAX_RETRY_DELAY_MS);
}

function statusError(response: Response, data: LegacyAny, message: string | null): Error {
  const error = new Error(message ?? `Ошибка запроса (${response.status})`) as LegacyAny;
  error.status = response.status;
  error.data = data;
  error.retryable = RETRYABLE_STATUSES.has(response.status);
  return error;
}

// Один toast на тип ошибки в течение 3 с: 429 сразу по десятку запросов
// не должен засыпать экран одинаковыми уведомлениями.
const lastNoticeAt = new Map<string, number>();
function notifyFailure(error: unknown): void {
  if (isAbortError(error)) return;
  const status = (error as LegacyAny)?.status as number | undefined;
  let key = 'network';
  let message = 'Нет связи с сервером. Проверьте соединение и попробуйте ещё раз.';
  if (status === 429) {
    key = 'rate-limit';
    message = 'Слишком много запросов. Немного подождите — мы повторим автоматически.';
  } else if (typeof status === 'number' && status >= 500) {
    key = 'server';
    message = 'Сервис временно недоступен. Повторите попытку чуть позже.';
  } else if (typeof status === 'number' && status >= 400) {
    // 4xx (401/403/404/422...) — ответ приложения, не проблема соединения.
    // Их обрабатывают вызывающие места; показывать «нет связи» неверно.
    return;
  }
  const now = Date.now();
  if (now - (lastNoticeAt.get(key) ?? 0) < 3000) return;
  lastNoticeAt.set(key, now);
  toast.error(message);
}

/**
 * Core request helper. Handles JSON serialization, error extraction,
 * централизованные ретраи на 429/5xx и видимую ошибку пользователю.
 * При ошибке всегда бросается Error — пустые данные никогда не подменяют ошибку.
 */
export async function apiRequest<T = LegacyAny>(
  method: string,
  path: string,
  {
    body,
    token,
    headers,
    signal: externalSignal,
    retries,
    notifyOnError = true,
  }: ApiRequestOptions = {}
): Promise<T> {
  const url = `${getApiUrl()}${path}`;
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  const maxRetries = retries ?? (IDEMPOTENT_METHODS.has(method.toUpperCase()) ? MAX_RETRIES : 1);

  const init: RequestInit = {
    method,
    credentials: 'include',
    headers: {
      ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
      ...authHeader(token),
      ...headers,
    },
    body: isFormData
      ? (body as FormData)
      : body !== undefined
      ? JSON.stringify(body)
      : undefined,
  };

  loadingStart();
  try {
    let lastError: unknown = null;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      let res: Response;
      try {
        res = await fetchOnce(url, init, externalSignal);
      } catch (error) {
        // Внешняя отмена (размонтирование/AbortController) — не ошибка и не ретрай.
        if (isAbortError(error) && externalSignal?.aborted) throw abortError();
        // Внутренний 15-с таймаут тоже считаем сетевой ошибкой и ретраим.
        const effectiveError = isAbortError(error)
          ? new Error('Превышено время ожидания запроса')
          : error;
        if (attempt >= maxRetries) {
          if (notifyOnError) notifyFailure(effectiveError);
          throw effectiveError;
        }
        lastError = effectiveError;
        await wait(retryAfterMsFromAttempt(attempt), externalSignal);
        continue;
      }

      if (!res.ok) {
        let data: LegacyAny = null;
        let message: string | null = null;
        try {
          data = await res.json();
          message = data?.error ?? data?.message ?? null;
        } catch {
          // non-JSON error body — fall through to default messages
        }
        const error = statusError(res, data, message);
        if ((error as LegacyAny).retryable !== true || attempt >= maxRetries) {
          if (notifyOnError) notifyFailure(error);
          throw error;
        }
        lastError = error;
        await wait(retryAfterMs(res, attempt), externalSignal);
        continue;
      }

      try {
        if (res.status === 204) return undefined as T;
        return (await res.json()) as T;
      } catch (error) {
        // Успешный ответ с битым JSON — это ошибка, а не пустой результат.
        if (notifyOnError) notifyFailure(error);
        throw error;
      }
    }
    if (notifyOnError) notifyFailure(lastError);
    throw lastError ?? new Error('Ошибка запроса');
  } finally {
    // Гарантированно сбрасываем счётчик и скрываем лоадер (в т.ч. при ошибке,
    // таймауте или отмене запроса).
    loadingEnd();
  }
}

function retryAfterMsFromAttempt(attempt: number): number {
  return Math.min(300 * 2 ** attempt + Math.floor(Math.random() * 150), MAX_RETRY_DELAY_MS);
}

/** GET helper. */
export function get<T = LegacyAny>(path: string, token?: string, signal?: AbortSignal): Promise<T> {
  return apiRequest<T>('GET', path, { token, signal });
}

/** POST helper. */
export function post<T = LegacyAny>(path: string, body?: unknown, token?: string, signal?: AbortSignal): Promise<T> {
  return apiRequest<T>('POST', path, { body, token, signal });
}

/** PATCH helper. */
export function patch<T = LegacyAny>(path: string, body?: unknown, token?: string, signal?: AbortSignal): Promise<T> {
  return apiRequest<T>('PATCH', path, { body, token, signal });
}

/** PUT helper. */
export function put<T = LegacyAny>(path: string, body?: unknown, token?: string, signal?: AbortSignal): Promise<T> {
  return apiRequest<T>('PUT', path, { body, token, signal });
}

/** DELETE helper. */
export function del<T = LegacyAny>(path: string, token?: string, signal?: AbortSignal): Promise<T> {
  return apiRequest<T>('DELETE', path, { token, signal });
}
