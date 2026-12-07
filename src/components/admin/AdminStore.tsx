import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Store,
  LogIn,
  UserPlus,
  LogOut,
  RefreshCw,
  Download,
  CheckCircle2,
  ExternalLink,
  Package,
  Search,
  FileArchive,
  ShieldCheck,
  Puzzle,
  LayoutTemplate,
  FileCode2,
  Palette,
  Database,
  ArrowUpCircle,
  Info,
} from 'lucide-react';
import { toast } from '@/components/Toast';
import { uploadTemplatePackage } from '@/lib/api';
import {
  applyUpdate,
  checkUpdate,
  getCachedRelease,
  type CmsRelease,
} from '@/lib/updates';

const LS_URL = 'vb_store_url';
const LS_TOKEN = 'vb_store_token';

const ENV_STORE_URL = (import.meta.env.VITE_STORE_URL as string | undefined) ?? '';

interface StoreUser {
  id: string;
  email: string;
  name: string;
  role: string;
}

interface StoreProduct {
  id: string;
  slug: string;
  title: string;
  type: string;
  summary: string;
  description: string;
  price_cents: number;
  currency: string;
  compatibility: string;
  author_name: string;
  downloads: number;
  latest_version: string | null;
  versions_count: number;
  owned: boolean;
  status: string;
}

const TYPE_LABELS: Record<string, string> = {
  template: 'Шаблон',
  module: 'Модуль',
  script: 'Скрипт',
  theme: 'Тема',
  cms: 'CMS',
  other: 'Другое',
};

const TYPE_ICONS: Record<string, typeof Package> = {
  template: LayoutTemplate,
  module: Puzzle,
  script: FileCode2,
  theme: Palette,
  cms: Database,
  other: Package,
};

function normalizeBase(value: string): string {
  return value.trim().replace(/\/+$/, '');
}

function formatPrice(cents: number, currency = 'RUB'): string {
  if (!cents) return 'Бесплатно';
  try {
    return new Intl.NumberFormat('ru-RU', {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(cents / 100);
  } catch {
    return `${Math.round(cents / 100)} ₽`;
  }
}

async function storeRequest<T>(
  base: string,
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(`${base}/api/store${path}`, {
    ...options,
    headers,
    cache: 'no-store',
  });
  if (!res.ok) {
    let message = `Ошибка магазина (${res.status})`;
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
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

function readFileName(disposition: string | null): string {
  if (!disposition) return 'package.zip';
  const utfMatch = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utfMatch) {
    try {
      return decodeURIComponent(utfMatch[1]);
    } catch {
      return utfMatch[1];
    }
  }
  const plain = disposition.match(/filename="([^"]+)"/i);
  return plain ? plain[1] : 'package.zip';
}

export function AdminStorePanel() {
  const [storeUrl, setStoreUrl] = useState(() => {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(LS_URL) : null;
    return saved || ENV_STORE_URL || '';
  });
  const [urlDraft, setUrlDraft] = useState(storeUrl);
  const [token, setToken] = useState<string | null>(() =>
    typeof localStorage !== 'undefined' ? localStorage.getItem(LS_TOKEN) : null
  );
  const [user, setUser] = useState<StoreUser | null>(null);
  const [products, setProducts] = useState<StoreProduct[]>([]);
  const [loading, setLoading] = useState(false);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [type, setType] = useState('all');

  const [release, setRelease] = useState<CmsRelease | null>(() => getCachedRelease());
  const [currentVersion, setCurrentVersion] = useState('');
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateError, setUpdateError] = useState('');
  const [updateNotice, setUpdateNotice] = useState('');

  const base = useMemo(() => normalizeBase(storeUrl), [storeUrl]);

  const persistToken = useCallback((next: string | null) => {
    setToken(next);
    if (typeof localStorage === 'undefined') return;
    if (next) localStorage.setItem(LS_TOKEN, next);
    else localStorage.removeItem(LS_TOKEN);
  }, []);

  const handleUnauthorized = useCallback(
    (error: unknown) => {
      const status = (error as { status?: number } | null)?.status;
      if (status === 401) {
        persistToken(null);
        setUser(null);
        setProducts([]);
        setAuthError('Сессия магазина истекла — войдите снова.');
        return true;
      }
      return false;
    },
    [persistToken]
  );

  const loadCatalog = useCallback(
    async (activeToken = token) => {
      if (!base || !activeToken) return;
      setCatalogLoading(true);
      try {
        const data = await storeRequest<{ products: StoreProduct[] }>(base, '/catalog', {}, activeToken);
        setProducts(data.products ?? []);
      } catch (error) {
        if (!handleUnauthorized(error)) {
          toast.error((error as Error).message || 'Не удалось загрузить каталог');
        }
      } finally {
        setCatalogLoading(false);
      }
    },
    [base, token, handleUnauthorized]
  );

  // Восстанавливаем сессию магазина при открытии раздела.
  useEffect(() => {
    if (!base || !token) return;
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const data = await storeRequest<{ user: StoreUser }>(base, '/me', {}, token);
        if (cancelled) return;
        setUser(data.user);
        await loadCatalog(token);
      } catch (error) {
        if (cancelled) return;
        if (!handleUnauthorized(error)) {
          toast.error((error as Error).message || 'Магазин недоступен');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, token]);

  // Проверяем обновление CMS при открытии раздела с активной сессией маркета.
  const refreshUpdate = useCallback(async (silent = false) => {
    if (!base || !token) return;
    setUpdateChecking(true);
    setUpdateError('');
    try {
      const result = await checkUpdate();
      if (!result) return;
      setCurrentVersion(result.current_version);
      setRelease(result.update_available ? result.release : null);
      if (!silent) {
        toast.success(
          result.update_available && result.release
            ? `Доступно обновление ${result.release.version}`
            : 'Обновлений нет — установлена актуальная версия'
        );
      }
    } catch (error) {
      if (!handleUnauthorized(error)) {
        setUpdateError((error as Error).message || 'Не удалось проверить обновления');
      }
    } finally {
      setUpdateChecking(false);
    }
  }, [base, token, handleUnauthorized]);

  useEffect(() => {
    if (!user || !base || !token) return;
    refreshUpdate(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, base, token]);

  async function handleApplyUpdate() {
    setUpdateBusy(true);
    setUpdateError('');
    setUpdateNotice('');
    try {
      const result = await applyUpdate();
      setUpdateNotice(
        `Обновление ${result.from_version} → ${result.to_version} установлено. ` +
          `Резервная копия: ${result.backup}. Сервер перезапускается — обновите страницу через несколько секунд.`
      );
      setRelease(null);
      toast.success(`Обновление ${result.to_version} установлено`);
    } catch (error) {
      if (!handleUnauthorized(error)) {
        setUpdateError((error as Error).message || 'Не удалось установить обновление');
      }
    } finally {
      setUpdateBusy(false);
    }
  }

  function saveUrl() {
    const next = normalizeBase(urlDraft);
    setStoreUrl(next);
    if (typeof localStorage !== 'undefined') {
      if (next) localStorage.setItem(LS_URL, next);
      else localStorage.removeItem(LS_URL);
    }
    if (next !== base) {
      persistToken(null);
      setUser(null);
      setProducts([]);
    }
    toast.success(next ? 'Адрес магазина сохранён' : 'Адрес магазина очищен');
  }

  async function handleAuth(event: React.FormEvent) {
    event.preventDefault();
    if (!base) {
      setAuthError('Сначала укажите адрес магазина');
      return;
    }
    setAuthBusy(true);
    setAuthError('');
    try {
      const path = authMode === 'login' ? '/login' : '/register';
      const payload =
        authMode === 'login'
          ? { email: form.email.trim(), password: form.password }
          : { name: form.name.trim(), email: form.email.trim(), password: form.password };
      const data = await storeRequest<{ token: string; user: StoreUser }>(base, path, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      persistToken(data.token);
      setUser(data.user);
      setForm({ name: '', email: '', password: '' });
      toast.success(
        authMode === 'login' ? `Вы вошли как ${data.user.name}` : 'Аккаунт магазина создан'
      );
      await loadCatalog(data.token);
    } catch (error) {
      setAuthError((error as Error).message || 'Не удалось выполнить вход');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleLogout() {
    try {
      if (base && token) {
        await storeRequest(base, '/logout', { method: 'POST' }, token);
      }
    } catch {
      /* локальный выход важнее */
    } finally {
      persistToken(null);
      setUser(null);
      setProducts([]);
      toast.info('Вы вышли из аккаунта магазина');
    }
  }

  async function downloadBlob(product: StoreProduct): Promise<{ blob: Blob; fileName: string }> {
    if (!base || !token) throw new Error('Требуется вход в аккаунт магазина');
    const res = await fetch(`${base}/api/store/download/${encodeURIComponent(product.id)}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    if (!res.ok) {
      let message = `Не удалось скачать файл (${res.status})`;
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
    return { blob: await res.blob(), fileName: readFileName(res.headers.get('Content-Disposition')) };
  }

  async function ensureOwned(product: StoreProduct) {
    if (product.owned) return;
    if (product.price_cents > 0) {
      throw new Error('Это платный пакет: оформите покупку в магазине, затем обновите каталог');
    }
    await storeRequest(base, `/products/${encodeURIComponent(product.slug)}/claim`, { method: 'POST' }, token);
    product.owned = true;
  }

  async function handleInstall(product: StoreProduct) {
    setBusyId(product.id);
    try {
      await ensureOwned(product);
      const { blob, fileName } = await downloadBlob(product);
      if (!fileName.toLowerCase().endsWith('.zip')) {
        toast.error(
          `Файл «${fileName}» не является ZIP-пакетом шаблона. Скачайте его из личного кабинета магазина.`
        );
        return;
      }
      const file = new File([blob], fileName, { type: 'application/zip' });
      const res = await uploadTemplatePackage(file);
      toast.success(
        res.message ??
          `Пакет «${res.template?.name ?? product.title}» установлен. Включите его в разделе «Шаблоны и модули».`
      );
      await loadCatalog();
    } catch (error) {
      if (!handleUnauthorized(error)) {
        toast.error((error as Error).message || 'Не удалось установить пакет');
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleDownloadOnly(product: StoreProduct) {
    setBusyId(product.id);
    try {
      await ensureOwned(product);
      const { blob, fileName } = await downloadBlob(product);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast.success(`Файл «${fileName}» скачивается`);
      await loadCatalog();
    } catch (error) {
      if (!handleUnauthorized(error)) {
        toast.error((error as Error).message || 'Не удалось скачать файл');
      }
    } finally {
      setBusyId(null);
    }
  }

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return products.filter((product) => {
      if (type !== 'all' && product.type !== type) return false;
      if (!needle) return true;
      return (
        product.title.toLowerCase().includes(needle) ||
        product.summary.toLowerCase().includes(needle) ||
        product.slug.toLowerCase().includes(needle)
      );
    });
  }, [products, query, type]);

  return (
    <div>
      <div className="ok-page-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 13, minWidth: 0 }}>
          <span
            style={{
              width: 46,
              height: 46,
              flexShrink: 0,
              display: 'grid',
              placeItems: 'center',
              borderRadius: 14,
              background: 'var(--primary-container)',
              color: 'var(--on-container)',
            }}
          >
            <Store size={22} />
          </span>
          <div style={{ minWidth: 0 }}>
            <p className="ok-eyebrow">Системное</p>
            <h1 style={{ fontSize: 26 }}>Магазин</h1>
            <p>Каталог шаблонов, модулей и скриптов VibeBoard CMS: покупка, скачивание и установка в один клик</p>
          </div>
        </div>
        <div className="ok-toolbar">
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => loadCatalog()}
            disabled={catalogLoading || !user}
          >
            <RefreshCw size={16} className={catalogLoading ? 'animate-spin' : undefined} /> Обновить
          </button>
          {base && (
            <a
              href={base}
              target="_blank"
              rel="noreferrer noopener"
              className="btn btn-outline"
              style={{ textDecoration: 'none' }}
            >
              <ExternalLink size={16} /> Открыть сайт
            </a>
          )}
        </div>
      </div>

      {/* Адрес магазина */}
      <section className="ok-panel" style={{ marginBottom: 14 }}>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <label className="ok-field" style={{ flex: 1, minWidth: 240, marginBottom: 0 }}>
            <span>Адрес магазина VibeBoard</span>
            <input
              value={urlDraft}
              onChange={(e) => setUrlDraft(e.target.value)}
              placeholder="https://store.example.com"
              inputMode="url"
            />
          </label>
          <button type="button" className="btn btn-primary" onClick={saveUrl}>
            Сохранить адрес
          </button>
        </div>
        <p style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 10, lineHeight: 1.55 }}>
          Укажите адрес внешнего сайта магазина без <code>/api</code>. Доступ к загрузкам привязан к
          аккаунту магазина, а не к домену доски.
        </p>
      </section>

      {!base ? (
        <section className="ok-panel" style={{ textAlign: 'center', padding: '36px 20px' }}>
          <Store size={40} style={{ color: 'var(--muted)', margin: '0 auto 12px' }} />
          <p style={{ fontWeight: 650 }}>Магазин ещё не подключён</p>
          <p style={{ color: 'var(--muted)', fontSize: 13, marginTop: 6 }}>
            Введите адрес магазина выше и сохраните — после этого появятся вход и каталог.
          </p>
        </section>
      ) : !user ? (
        <section className="ok-panel" style={{ maxWidth: 520 }}>
          <div className="ok-tabs" style={{ marginBottom: 16 }}>
            <button
              type="button"
              className={authMode === 'login' ? 'ok-chip selected' : 'ok-chip'}
              onClick={() => {
                setAuthMode('login');
                setAuthError('');
              }}
            >
              Вход
            </button>
            <button
              type="button"
              className={authMode === 'register' ? 'ok-chip selected' : 'ok-chip'}
              onClick={() => {
                setAuthMode('register');
                setAuthError('');
              }}
            >
              Регистрация
            </button>
          </div>

          <form onSubmit={handleAuth}>
            {authMode === 'register' && (
              <label className="ok-field">
                <span>Имя</span>
                <input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="Как к вам обращаться"
                  autoComplete="name"
                  required
                  minLength={2}
                />
              </label>
            )}
            <label className="ok-field">
              <span>Email</span>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="you@example.com"
                autoComplete="email"
                required
              />
            </label>
            <label className="ok-field">
              <span>Пароль</span>
              <input
                type="password"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                placeholder={authMode === 'login' ? 'Ваш пароль' : 'Минимум 8 символов'}
                autoComplete={authMode === 'login' ? 'current-password' : 'new-password'}
                required
                minLength={authMode === 'login' ? 1 : 8}
              />
            </label>

            {authError && (
              <p style={{ color: 'var(--error)', fontSize: 13, marginBottom: 12 }}>{authError}</p>
            )}

            <button type="submit" className="btn btn-primary" disabled={authBusy || loading}>
              {authMode === 'login' ? <LogIn size={16} /> : <UserPlus size={16} />}
              {authBusy ? 'Подождите…' : authMode === 'login' ? 'Войти в магазин' : 'Создать аккаунт'}
            </button>
          </form>

          <p style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 14, lineHeight: 1.55 }}>
            Один аккаунт для магазина, форума и личного кабинета. Бесплатные пакеты выдаются сразу,
            платные — после оплаты с баланса аккаунта.
          </p>
        </section>
      ) : (
        <>
          <section
            className="ok-panel"
            style={{
              marginBottom: 14,
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <span
              style={{
                width: 42,
                height: 42,
                flexShrink: 0,
                display: 'grid',
                placeItems: 'center',
                borderRadius: 13,
                background: 'var(--low)',
                color: 'var(--primary)',
              }}
            >
              <ShieldCheck size={20} />
            </span>
            <div style={{ flex: 1, minWidth: 200 }}>
              <p style={{ fontSize: 14, fontWeight: 650 }}>{user.name}</p>
              <p style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 3 }}>
                {user.email}
                {user.role === 'admin' ? ' · администратор магазина' : ''}
              </p>
            </div>
            <button type="button" className="btn btn-outline" onClick={handleLogout}>
              <LogOut size={16} /> Выйти
            </button>
          </section>

          {(release || updateNotice || updateError || currentVersion) && (
            <section
              className="ok-panel"
              style={{
                marginBottom: 14,
                borderColor: release ? 'var(--primary)' : undefined,
                boxShadow: release ? '0 0 0 1px var(--primary) inset' : undefined,
              }}
            >
              <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
                <span
                  style={{
                    width: 42,
                    height: 42,
                    flexShrink: 0,
                    display: 'grid',
                    placeItems: 'center',
                    borderRadius: 13,
                    background: release ? 'var(--primary-container)' : 'var(--low)',
                    color: release ? 'var(--on-container)' : 'var(--muted)',
                  }}
                >
                  {release ? <ArrowUpCircle size={20} /> : <Info size={20} />}
                </span>
                <div style={{ flex: 1, minWidth: 220 }}>
                  <p style={{ fontWeight: 700, fontSize: 14.5 }}>
                    {release
                      ? `Доступно обновление ${release.version}`
                      : updateNotice
                        ? 'Обновление установлено'
                        : 'Обновления CMS'}
                  </p>
                  <p style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 4, lineHeight: 1.55 }}>
                    {release
                      ? `Текущая версия: ${currentVersion || '—'}. Код будет заменён, база, загрузки, .env и настройки сохранятся. Перед установкой создаётся резервная копия.`
                      : updateNotice ||
                        (updateError
                          ? updateError
                          : `Установлена версия ${currentVersion || '—'}.`)}
                  </p>
                  {release?.changelog && (
                    <pre
                      style={{
                        marginTop: 8,
                        padding: '8px 10px',
                        borderRadius: 9,
                        background: 'var(--low)',
                        color: 'var(--muted)',
                        fontSize: 11.5,
                        lineHeight: 1.5,
                        whiteSpace: 'pre-wrap',
                        maxHeight: 120,
                        overflow: 'auto',
                      }}
                    >
                      {release.changelog}
                    </pre>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => refreshUpdate()}
                    disabled={updateChecking || updateBusy}
                  >
                    <RefreshCw size={16} className={updateChecking ? 'animate-spin' : undefined} /> Проверить
                  </button>
                  {release && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={handleApplyUpdate}
                      disabled={updateBusy}
                    >
                      <ArrowUpCircle size={16} />
                      {updateBusy ? 'Установка…' : 'Установить обновление'}
                    </button>
                  )}
                </div>
              </div>
              {updateError && release && (
                <p style={{ color: 'var(--error)', fontSize: 12.5, marginTop: 10 }}>{updateError}</p>
              )}
            </section>
          )}

          <div style={{ display: 'flex', gap: 9, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
            <label className="ok-field" style={{ flex: 1, minWidth: 200, marginBottom: 0 }}>
              <span className="sr-only">Поиск</span>
              <div style={{ position: 'relative' }}>
                <Search
                  size={16}
                  style={{ position: 'absolute', left: 13, top: '50%', transform: 'translateY(-50%)', color: 'var(--muted)' }}
                />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Поиск по каталогу…"
                  style={{ paddingLeft: 38 }}
                />
              </div>
            </label>
            <select
              className="ok-chip"
              value={type}
              onChange={(e) => setType(e.target.value)}
              style={{ minHeight: 48, padding: '0 14px', background: 'var(--low)', color: 'var(--text)' }}
            >
              <option value="all">Все типы</option>
              {Object.entries(TYPE_LABELS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          {catalogLoading && products.length === 0 ? (
            <div className="ok-panel" style={{ textAlign: 'center', padding: '36px 20px', color: 'var(--muted)' }}>
              Загрузка каталога…
            </div>
          ) : filtered.length === 0 ? (
            <div className="ok-panel" style={{ textAlign: 'center', padding: '36px 20px' }}>
              <Package size={38} style={{ color: 'var(--muted)', margin: '0 auto 10px' }} />
              <p style={{ fontWeight: 650 }}>Ничего не найдено</p>
              <p style={{ color: 'var(--muted)', fontSize: 13, marginTop: 6 }}>
                Измените запрос или откройте полный каталог на сайте магазина.
              </p>
            </div>
          ) : (
            <div style={{ display: 'grid', gap: 12 }}>
              {filtered.map((product) => {
                const Icon = TYPE_ICONS[product.type] ?? Package;
                const isZip =
                  product.type === 'template' ||
                  product.type === 'module' ||
                  product.type === 'script' ||
                  product.type === 'theme';
                const busy = busyId === product.id;
                return (
                  <article key={product.id} className="ok-panel">
                    <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                      <span
                        style={{
                          width: 46,
                          height: 46,
                          flexShrink: 0,
                          display: 'grid',
                          placeItems: 'center',
                          borderRadius: 13,
                          background: 'var(--low)',
                          color: 'var(--primary)',
                        }}
                      >
                        <Icon size={21} />
                      </span>
                      <div style={{ flex: 1, minWidth: 220 }}>
                        <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', alignItems: 'center' }}>
                          <span className="ok-chip" style={{ minHeight: 24, padding: '2px 10px', fontSize: 11 }}>
                            {TYPE_LABELS[product.type] ?? product.type}
                          </span>
                          {product.latest_version && (
                            <span className="ok-chip" style={{ minHeight: 24, padding: '2px 10px', fontSize: 11 }}>
                              v{product.latest_version}
                            </span>
                          )}
                          <span
                            className="ok-chip"
                            style={{
                              minHeight: 24,
                              padding: '2px 10px',
                              fontSize: 11,
                              color: product.price_cents === 0 ? 'var(--success, #16a34a)' : 'var(--primary)',
                            }}
                          >
                            {formatPrice(product.price_cents, product.currency)}
                          </span>
                          {product.owned && (
                            <span
                              className="ok-chip"
                              style={{ minHeight: 24, padding: '2px 10px', fontSize: 11, color: 'var(--success, #16a34a)' }}
                            >
                              <CheckCircle2 size={12} /> Доступен
                            </span>
                          )}
                        </div>
                        <p style={{ fontWeight: 650, fontSize: 15, marginTop: 7 }}>{product.title}</p>
                        <p style={{ fontSize: 13, color: 'var(--muted)', marginTop: 4, lineHeight: 1.5 }}>
                          {product.summary || product.description}
                        </p>
                        <p style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 6 }}>
                          {product.author_name}
                          {product.compatibility ? ` · ${product.compatibility}` : ''}
                          {product.versions_count ? ` · версий: ${product.versions_count}` : ''}
                          {product.downloads ? ` · скачиваний: ${product.downloads}` : ''}
                        </p>
                      </div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                        {isZip ? (
                          <button
                            type="button"
                            className="btn btn-primary"
                            onClick={() => handleInstall(product)}
                            disabled={busy}
                          >
                            <Download size={16} /> {busy ? 'Установка…' : 'Скачать и установить'}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="btn btn-outline"
                          onClick={() => handleDownloadOnly(product)}
                          disabled={busy}
                        >
                          <FileArchive size={16} /> Скачать
                        </button>
                        {product.price_cents > 0 && !product.owned && (
                          <a
                            href={`${base}/modules/${encodeURIComponent(product.slug)}`}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="btn btn-outline"
                            style={{ textDecoration: 'none' }}
                          >
                            <ExternalLink size={16} /> Купить
                          </a>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          <p style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 14, lineHeight: 1.6 }}>
            Установленные пакеты появляются в разделе «Шаблоны и модули» выключенными. Включите нужный
            пакет, а шаблон дополнительно активируйте. Скрипты из пакетов выполняются только при
            включённой глобальной настройке.
          </p>
        </>
      )}
    </div>
  );
}

export default AdminStorePanel;
