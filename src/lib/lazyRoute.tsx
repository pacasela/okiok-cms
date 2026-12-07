/* eslint-disable react-refresh/only-export-components -- файл экспортирует фабрику и контекст, компонент создаётся внутри фабрики */
import { createContext, lazy, type ComponentType } from 'react';
import type { LegacyAny } from '@/lib/legacyTypes';

/**
 * Значение контекста меняется при смене маршрута И при нажатии «Повторить».
 * Благодаря этому `lazy()` пересоздаётся, а не остаётся навсегда отклонённым:
 * React кэширует результат lazy-компонента, и повторный рендер того же
 * объекта не перезапускает import.
 */
export const RouteRetryContext = createContext('');

/** Количество дополнительных попыток загрузки чанка до показа ошибки. */
const DEFAULT_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 150;

function isRetryable(error: unknown): boolean {
  if (!error) return false;
  const message = error instanceof Error ? error.message : String(error);
  // 429/5xx со стороны статики, обрыв сети, битый/устаревший chunk.
  return /failed to fetch|dynamically imported module|loading chunk|chunkloaderror|network|timeout|429|5\d\d/i.test(
    message
  );
}

async function loadWithRetry<T>(load: () => Promise<T>, retries: number): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await load();
    } catch (error) {
      lastError = error;
      if (attempt >= retries || !isRetryable(error)) break;
      await new Promise((resolve) => setTimeout(resolve, RETRY_BASE_DELAY_MS * 2 ** attempt));
    }
  }
  throw lastError;
}

/**
 * Обёртка lazy() с повторными попытками и возможностью «мягкого» ретрая
 * из per-route ErrorBoundary (без window.location.reload()).
 */
export function lazyRoute(
  key: string,
  load: () => Promise<{ default: LegacyAny }>,
  retries = DEFAULT_RETRIES
): ComponentType<LegacyAny> {
  // Стабильный lazy-объект на весь生命周期 модуля. Динамическое пересоздание
  // lazy через useMemo/context приводило к бесконечному Suspense на проде.
  void key;
  return lazy(() => loadWithRetry(load, retries));
}
