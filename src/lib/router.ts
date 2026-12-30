import { useEffect, useState, useCallback } from 'react';

declare global {
  interface Window {
    __OK_SHOP_SLUG__?: string;
    __OK_SHOP_HOST__?: boolean;
  }
}

export interface Route {
  path: string;
  params: Record<string, string>;
  query: URLSearchParams;
}

/** Внутреннее событие навигации для History API (pushState не вызывает hashchange). */
const ROUTE_EVENT = 'okiok:routechange';

function parsePath(raw: string): Route {
  const [pathPart, queryPart] = raw.split('?');
  return { path: pathPart || '/', params: {}, query: new URLSearchParams(queryPart ?? '') };
}

/** Старые ссылки вида #/product/foo: возвращает путь без решётки или null. */
function legacyHashPath(): string | null {
  const hash = window.location.hash;
  if (!hash.startsWith('#/')) return null;
  return hash.slice(1) || '/';
}

function parseLocation(): Route {
  // Магазин на поддомене (company.okiok.ru): корень отдаёт магазин по slug из index.html.
  const shopHost = window.__OK_SHOP_HOST__ === true;
  const shopSlug = window.__OK_SHOP_SLUG__;
  const legacy = legacyHashPath();
  if (legacy) {
    // Одноразовая миграция старой hash-ссылки на обычный URL.
    try {
      window.history.replaceState(null, '', legacy === '/' ? '/' : legacy);
    } catch {
      /* ignore */
    }
    return parsePath(legacy);
  }
  if (shopHost && (window.location.pathname === '/' || window.location.pathname === '')) {
    // Поддомен магазина: найден — открываем витрину, не найден — 404 магазина
    // (а не главную OkiOk, несмотря на HTTP 404 от сервера).
    return {
      path: shopSlug ? `/company/${encodeURIComponent(shopSlug)}` : '/shop-not-found',
      params: {},
      query: new URLSearchParams(window.location.search),
    };
  }
  // Хэш без ведущего «/» (якорь на странице) в маршрутизации не участвует.
  return parsePath(`${window.location.pathname}${window.location.search}`);
}

/** Текущий путь + query (без hash). */
export function getCurrentPath(): string {
  return `${window.location.pathname}${window.location.search}`;
}

/** Текущие query-параметры с поддержкой старых hash-ссылок. */
export function getCurrentQuery(): URLSearchParams {
  const raw = legacyHashPath() ?? getCurrentPath();
  return new URLSearchParams(raw.split('?')[1] ?? '');
}

export function useRouter() {
  const [route, setRoute] = useState<Route>(() => parseLocation());

  useEffect(() => {
    const handler = () => {
      setRoute(parseLocation());
      window.scrollTo(0, 0);
    };
    window.addEventListener('popstate', handler);
    window.addEventListener(ROUTE_EVENT, handler);
    // Если страница открыта по старой hash-ссылке, нормализуем адрес сразу.
    if (legacyHashPath()) handler();
    return () => {
      window.removeEventListener('popstate', handler);
      window.removeEventListener(ROUTE_EVENT, handler);
    };
  }, []);

  const navigateCb = useCallback((to: string) => navigate(to), []);

  return { route, navigate: navigateCb };
}

export function navigate(to: string) {
  if (typeof window === 'undefined') return;
  let target = to || '/';
  if (target.startsWith('#')) target = target.slice(1) || '/';
  if (!target.startsWith('/')) target = `/${target}`;
  window.history.pushState(null, '', target);
  window.dispatchEvent(new Event(ROUTE_EVENT));
}

/**
 * Возвращает URL защищённых разделов (создание/редактирование), чтобы после
 * входа вернуться туда же: requireAuth('/create') -> '/signin?next=/create'.
 */
export function withReturnUrl(path: string): string {
  const next = path.startsWith('/') ? path : `/${path}`;
  return `/signin?next=${encodeURIComponent(next)}`;
}

/** Требует авторизацию для перехода по path: редирект на вход с return-url. */
export function redirectToAuth(path = '/create'): void {
  navigate(withReturnUrl(path));
}

/** Сохраняет текущий путь в next и уводит на страницу входа. */
export function redirectToAuthCurrent(): void {
  navigate(withReturnUrl(parseLocation().path));
}

// Pattern matching: /product/:slug -> /product/iphone-15
export function matchRoute(pattern: string, path: string): Record<string, string> | null {
  const patternParts = pattern.split('/').filter(Boolean);
  const pathParts = path.split('/').filter(Boolean);

  if (patternParts.length !== pathParts.length) return null;

  const params: Record<string, string> = {};
  for (let i = 0; i < patternParts.length; i++) {
    if (patternParts[i].startsWith(':')) {
      // Декодируем percent-encoding: битый %-escape не должен валить SPA
      // через ErrorBoundary, поэтому ловим исключение и отдаём 404.
      try {
        params[patternParts[i].slice(1)] = decodeURIComponent(pathParts[i]);
      } catch {
        return null;
      }
    } else if (patternParts[i] !== pathParts[i]) {
      return null;
    }
  }
  return params;
}
