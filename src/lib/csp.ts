/**
 * Защита от инъекции внешних скриптов/iframes, которые запрещены CSP сайта.
 *
 * Серверная CSP является источником истины, но браузер не даёт JS читать её
 * заголовки. Поэтому используются два механизма:
 *
 * 1) Default-deny whitelist: по умолчанию внешние хосты не разрешены. Список
 *    можно расширить через `window.__OKIOK_CSP_ALLOWED_HOSTS__` (например,
 *    после того как инфраструктура добавит их в CSP). Для обратной совместимости
 *    поддерживается также массив хостов в `window.__SITE_CSP_CONFIG__.allowedHosts`.
 * 2) Feature-detect через событие `securitypolicyviolation`: если браузер
 *    сообщил, что хост заблокирован CSP, он записывается в блок-лист на текущую
 *    сессию и больше не инъектируется (даже если попал в whitelist).
 *
 * Вызов `canLoadExternal()` обязателен перед созданием <script>/<iframe>.
 */

declare global {
  interface Window {
    __OKIOK_CSP_ALLOWED_HOSTS__?: string[];
    __SITE_CSP_CONFIG__?: { allowedHosts?: string[] };
  }
}

/** Хосты, заблокированные CSP и обнаруженные в рантайме. */
const blockedHosts = new Set<string>();
let watcherInstalled = false;

function configuredHosts(): string[] {
  if (typeof window === 'undefined') return [];
  const direct = Array.isArray(window.__OKIOK_CSP_ALLOWED_HOSTS__)
    ? window.__OKIOK_CSP_ALLOWED_HOSTS__
    : [];
  const nestedHosts = window.__SITE_CSP_CONFIG__?.allowedHosts;
  const nested = Array.isArray(nestedHosts) ? nestedHosts : [];
  return [...direct, ...nested]
    .filter((host): host is string => typeof host === 'string')
    .map((host) => host.toLowerCase().replace(/^\./, ''));
}

function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/\.$/, '');
}

function hostMatches(host: string, allowed: string): boolean {
  return host === allowed || host.endsWith(`.${allowed}`);
}

/** Устанавливает слушатель нарушений CSP (один раз за время жизни страницы). */
export function installCspWatcher(): void {
  if (typeof window === 'undefined' || watcherInstalled) return;
  watcherInstalled = true;
  if (!('SecurityPolicyViolationEvent' in window)) return;
  window.addEventListener('securitypolicyviolation', (event) => {
    const violation = event as SecurityPolicyViolationEvent;
    if (!violation.blockedURI) return;
    try {
      const host = normalizeHost(new URL(violation.blockedURI).hostname);
      if (host) {
        blockedHosts.add(host);
        window.dispatchEvent(new CustomEvent('okiok:csp-blocked', { detail: { host } }));
      }
    } catch {
      /* blockedURI может быть 'inline'/'data' — игнорируем */
    }
  });
}

export function isHostBlockedByCsp(host: string): boolean {
  return blockedHosts.has(normalizeHost(host));
}

export function isCspAllowedHost(host: string): boolean {
  const normalized = normalizeHost(host);
  if (blockedHosts.has(normalized)) return false;
  return configuredHosts().some((allowed) => hostMatches(normalized, allowed));
}

/**
 * Можно ли создать внешний <script>/<iframe> для данного URL.
 * ownOrigin=true разрешает same-origin адреса (они не попадают под CSP-whitelist).
 */
export function canLoadExternal(raw: string, ownOrigin = false): boolean {
  if (typeof raw !== 'string' || !raw) return false;
  if (typeof window === 'undefined') return false;
  installCspWatcher();
  let url: URL;
  try {
    url = new URL(raw, window.location.href);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  if (url.protocol !== 'https:') return false;
  if (ownOrigin && url.origin === window.location.origin) return true;
  return isCspAllowedHost(url.hostname);
}

/** Утилита для отладки/тестов: сбросить выученный блок-лист. */
export function resetCspBlockedHosts(): void {
  blockedHosts.clear();
}
