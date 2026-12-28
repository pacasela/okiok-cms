/**
 * Валидация внешних ссылок из пользовательских/админских данных.
 *
 * Ни одна строка из БД (website, social_links, payment_url, file_path, video_url)
 * не должна попадать в href/src до проверки схемы и хоста. Это убирает векторы
 * `javascript:`, `data:`, `vbscript:` и подмену хоста платежей.
 */

declare global {
  interface Window {
    /** Дополнительные хосты для ассетов модулей/шаблонов (кроме same-origin). */
    __OKIOK_MODULE_ASSET_HOSTS__?: string[];
  }
}

/**
 * Разрешены только same-origin ассеты или https-хосты из явного списка.
 * Проверка вызывается перед созданием <script>/<link>/import() для кода,
 * пришедшего из админских данных (манифест модуля/шаблона).
 */
export function isAllowedAssetUrl(raw: unknown): boolean {
  if (typeof raw !== 'string' || !raw || typeof window === 'undefined') return false;
  try {
    const url = new URL(raw, window.location.href);
    if (url.username || url.password) return false;
    if (url.origin === window.location.origin) return true;
    if (url.protocol !== 'https:') return false;
    const hosts = Array.isArray(window.__OKIOK_MODULE_ASSET_HOSTS__)
      ? window.__OKIOK_MODULE_ASSET_HOSTS__
      : [];
    const host = url.hostname.toLowerCase();
    return hosts.some(
      (h) => typeof h === 'string' && (host === h.toLowerCase() || host.endsWith(`.${h.toLowerCase()}`))
    );
  } catch {
    return false;
  }
}

export interface SafeUrlOptions {
  /** Разрешить относительные '/…-' пути (uploads, внутренние страницы). */
  allowRelative?: boolean;
  /** Разрешить http (по умолчанию только https). */
  allowHttp?: boolean;
  /** Точные хосты или поддомены (example.com и *.example.com). */
  allowedHosts?: string[];
}

function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/\.$/, '');
}

function hostMatches(host: string, allowed: string): boolean {
  const normalizedAllowed = normalizeHost(allowed).replace(/^\*\./, '');
  return host === normalizedAllowed || host.endsWith(`.${normalizedAllowed}`);
}

/**
 * Возвращает безопасный URL или null. `null` означает: ссылку не рендерим.
 */
export function safeExternalUrl(value: unknown, options: SafeUrlOptions = {}): string | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw || Array.from(raw).some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127)) {
    return null;
  }

  const isRelative = raw.startsWith('/') && !raw.startsWith('//');
  if (isRelative) {
    if (!options.allowRelative) return null;
    return raw;
  }

  // Явно требуем схему: протокол-относительные '//evil.com' и голые имена
  // хостов не должны превращаться во внешние переходы.
  if (!/^https?:\/\//i.test(raw)) return null;

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (!options.allowHttp && url.protocol !== 'https:') return null;
  if (options.allowHttp && url.protocol !== 'https:' && url.protocol !== 'http:') return null;

  const host = normalizeHost(url.hostname);
  if (options.allowedHosts?.length && !options.allowedHosts.some((h) => hostMatches(host, h))) {
    return null;
  }
  return url.href;
}

/** Хосты платёжных провайдеров, куда допустим редирект/проверка платежа. */
export const PAYMENT_HOSTS: string[] = [
  'tbank.ru',
  'tinkoff.ru',
  't-static.ru',
  'securepay.ru',
  'securepay.tinkoff.ru',
  'payment.tinkoff.ru',
];

export function safePaymentUrl(value: unknown): string | null {
  return safeExternalUrl(value, { allowedHosts: PAYMENT_HOSTS });
}

/**
 * Вложения чата: внутренние '/uploads/...', приватные
 * '/api/conversations/attachments/<uuid>' или внешние http(s).
 * scheme != http(s) (data:, blob:, javascript:) отклоняется.
 *
 * Приватные вложения переписки отдаются только авторизованным маршрутом с
 * проверкой участия в диалоге — раньше этот путь отбрасывался, и голосовые
 * сообщения (у них нет текста) показывались пустым пузырём.
 */
export function safeAttachmentUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (raw.startsWith('/uploads/') && !raw.startsWith('//')) return raw;
  if (/^\/api\/conversations\/attachments\/[0-9a-f-]{36}$/i.test(raw)) return raw;
  return safeExternalUrl(raw, { allowHttp: true });
}
