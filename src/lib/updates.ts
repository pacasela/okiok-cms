/**
 * Проверка и установка обновлений CMS из маркета.
 *
 * Обновления проверяются только для администратора доски. Адрес маркета и
 * токен аккаунта берутся из тех же ключей localStorage, что и в разделе
 * «Магазин» (`vb_store_url`, `vb_store_token`).
 */
export interface CmsRelease {
  product_id: string;
  slug: string;
  title: string;
  version: string;
  file_name: string;
  file_size: number;
  sha256: string;
  changelog: string;
  published_at: string;
  download_url: string;
}

export interface UpdateCheckResult {
  current_version: string;
  update_available: boolean;
  release: CmsRelease | null;
}

export interface UpdateApplyResult {
  status: string;
  from_version: string;
  to_version: string;
  backup: string;
  migrations: string;
  restart: string;
}

const LS_URL = 'vb_store_url';
const LS_TOKEN = 'vb_store_token';
const LS_RELEASE = 'vb_update_release';
const EVENT = 'vb:update-status';

function storeCredentials(): { url: string; token: string } {
  if (typeof localStorage === 'undefined') return { url: '', token: '' };
  return {
    url: (localStorage.getItem(LS_URL) || '').trim().replace(/\/+$/, ''),
    token: (localStorage.getItem(LS_TOKEN) || '').trim(),
  };
}

export function getCachedRelease(): CmsRelease | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LS_RELEASE);
    return raw ? (JSON.parse(raw) as CmsRelease) : null;
  } catch {
    return null;
  }
}

function setCachedRelease(release: CmsRelease | null): void {
  if (typeof localStorage === 'undefined') return;
  if (release) localStorage.setItem(LS_RELEASE, JSON.stringify(release));
  else localStorage.removeItem(LS_RELEASE);
  window.dispatchEvent(new CustomEvent(EVENT, { detail: release }));
}

async function updatesRequest<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`/api/updates${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    let message = `Ошибка проверки обновлений (${res.status})`;
    try {
      const data = await res.json();
      message = data?.error || message;
    } catch {
      /* ignore */
    }
    const error = new Error(message) as Error & { status?: number };
    error.status = res.status;
    throw error;
  }
  return (await res.json()) as T;
}

/** Есть ли сохранённые данные для проверки обновлений. */
export function canCheckUpdates(): boolean {
  const { url, token } = storeCredentials();
  return Boolean(url && token);
}

export async function checkUpdate(): Promise<UpdateCheckResult | null> {
  const { url, token } = storeCredentials();
  if (!url || !token) return null;
  const result = await updatesRequest<UpdateCheckResult>('/check', { url, token });
  setCachedRelease(result.update_available ? result.release : null);
  return result;
}

export async function applyUpdate(): Promise<UpdateApplyResult> {
  const { url, token } = storeCredentials();
  if (!url || !token) throw new Error('Сначала подключите магазин и войдите в аккаунт');
  const result = await updatesRequest<UpdateApplyResult>('/apply', { url, token });
  setCachedRelease(null);
  return result;
}

export function clearCachedRelease(): void {
  setCachedRelease(null);
}
