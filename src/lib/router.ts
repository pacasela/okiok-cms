import { useEffect, useState, useCallback } from 'react';

declare global {
  interface Window {
    __OK_SHOP_SLUG__?: string;
  }
}

export interface Route {
  path: string;
  params: Record<string, string>;
  query: URLSearchParams;
}

function parseHash(): Route {
  // Поддомен магазина (company.okiok.ru): сервер подставил slug в index.html.
  const shopSlug = window.__OK_SHOP_SLUG__;
  if (shopSlug && !window.location.hash) {
    return { path: `/company/${encodeURIComponent(shopSlug)}`, params: {}, query: new URLSearchParams(window.location.search.slice(1)) };
  }
  let raw = window.location.hash.slice(1);
  // Поддержка прямых ссылок без "#": nginx отдаёт SPA по /stores, /company/x и т.д.,
  // но роутер раньше читал только hash и открывал главную. Нормализуем URL
  // к hash-роуту без перезагрузки, чтобы внутренние переходы продолжали работать.
  if (!raw) {
    const { pathname, search } = window.location;
    if (pathname && pathname !== '/' && !pathname.startsWith('/api/') && !pathname.startsWith('/uploads/')) {
      raw = pathname + search;
      window.history.replaceState(null, '', '/#' + raw);
    } else if (search) {
      raw = '/' + search;
      window.history.replaceState(null, '', '/#/' + search);
    } else {
      raw = '/';
    }
  }
  const [pathPart, queryPart] = raw.split('?');
  const path = pathPart || '/';
  const query = new URLSearchParams(queryPart ?? '');
  return { path, params: {}, query };
}

export function useRouter() {
  const [route, setRoute] = useState<Route>(parseHash());

  useEffect(() => {
    const handler = () => {
      setRoute(parseHash());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', handler);
    return () => window.removeEventListener('hashchange', handler);
  }, []);

  const navigate = useCallback((to: string) => {
    window.location.hash = to;
  }, []);

  return { route, navigate };
}

export function navigate(to: string) {
  window.location.hash = to;
}

/**
 * Возвращает URL с сохранённым обратным адресом (для входа/регистрации),
 * чтобы после авторизации пользователь вернулся к исходному действию.
 * Пример: requireAuth('/create') -> '#/signin?next=/create'
 */
export function withReturnUrl(path: string): string {
  const next = path.startsWith('/') ? path : `/${path}`;
  return `/signin?next=${encodeURIComponent(next)}`;
}

/** Перенаправляет неавторизованного пользователя на страницу входа с возвратом. */
export function redirectToAuth(path = '/create'): void {
  navigate(withReturnUrl(path));
}

/** Редирект на вход с возвратом на ТЕКУЩУЮ страницу (для hash-роутера). */
export function redirectToAuthCurrent(): void {
  navigate(withReturnUrl(parseHash().path));
}

// Pattern matching: /product/:slug -> /product/iphone-15
export function matchRoute(pattern: string, path: string): Record<string, string> | null {
  const patternParts = pattern.split('/').filter(Boolean);
  const pathParts = path.split('/').filter(Boolean);

  if (patternParts.length !== pathParts.length) return null;

  const params: Record<string, string> = {};
  for (let i = 0; i < patternParts.length; i++) {
    if (patternParts[i].startsWith(':')) {
      // Некорректный percent-encoding во внешней ссылке не должен ронять
      // весь SPA через ErrorBoundary — считаем маршрут несовпавшим (404).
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
