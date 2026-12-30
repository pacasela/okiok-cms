/**
 * Автоматическая отправка URL в Яндекс через IndexNow.
 *
 * Ключ публичный (не секрет): он лежит в public/<key>.txt и отдаётся с сайта
 * по адресу https://okiok.ru/<key>.txt. Яндекс проверяет ключ и ставит
 * переданные URL в очередь обхода. Ошибки сети не влияют на работу сайта.
 */
const SITE = String(process.env.PUBLIC_SITE_URL || 'https://okiok.ru').replace(/\/+$/, '');
const KEY = String(process.env.INDEXNOW_KEY || 'okiok-seo-indexnow-2026-key').trim();
const ENDPOINT = 'https://yandex.com/indexnow';

function absolute(pathOrUrl) {
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  return `${SITE}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;
}

/**
 * Отправляет список путей/URL в IndexNow. Возвращает {ok,status,error}.
 * Никогда не бросает исключение.
 */
export async function pingIndexNow(paths) {
  try {
    if (!KEY) return { ok: false, skipped: true };
    const list = Array.from(new Set((paths || []).map(absolute).filter(Boolean))).slice(0, 10000);
    if (!list.length) return { ok: true, skipped: true, count: 0 };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          host: new URL(SITE).host,
          key: KEY,
          keyLocation: `${SITE}/${KEY}.txt`,
          urlList: list,
        }),
        signal: controller.signal,
      });
      const text = await res.text().catch(() => '');
      if (!res.ok) {
        console.warn(`[indexnow] HTTP ${res.status}: ${text.slice(0, 200)}`);
      }
      return { ok: res.ok, status: res.status, count: list.length, error: res.ok ? null : text.slice(0, 200) };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    console.warn('[indexnow] failed:', err?.message || err);
    return { ok: false, error: err?.message || 'network error' };
  }
}

export const INDEXNOW_KEY = KEY;
