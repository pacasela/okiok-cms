
import { getErrorMessage } from '@/lib/utils';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Puzzle,
  Package,
  Layers,
  Upload,
  Trash2,
  RefreshCw,
  Power,
  Play,
  ShieldAlert,
  ShieldCheck,
  FileArchive,
  Home,
  AlertTriangle,
} from 'lucide-react';
import { toast } from '@/components/Toast';
import { loadActiveModules, moduleApi } from '@/lib/okiokModules';
import { isLegacyModuleZip, isRuntimeModuleZip } from '@/lib/modulePackageKind';
import {
  fetchTemplatesAdmin,
  uploadTemplatePackage,
  setTemplateEnabled,
  activateSiteTemplate,
  deactivateSiteTemplate,
  deleteSiteTemplate,
  updateTemplateScriptSettings,
} from '@/lib/api';
import { reloadTemplates, type SiteTemplate } from '@/lib/templates';

type Filter = 'all' | 'template' | 'module' | 'script';
type OnlyType = Exclude<Filter, 'all'>;

interface AdminTemplatesPanelProps {
  /** Какие legacy-пакеты показывает этот раздел. */
  allowedTypes?: OnlyType[];
}

const SECTION_META: Record<
  Filter,
  { title: string; subtitle: string; empty: string; uploadLabel: string }
> = {
  all: {
    title: 'Шаблоны',
    subtitle: 'Оформление сайта и legacy-скрипты. Новые модули управляются в разделе «Модули».',
    empty: 'Загрузите ZIP-шаблон или ZIP со скриптом, либо включите встроенный шаблон.',
    uploadLabel: 'Загрузить ZIP',
  },
  template: {
    title: 'Шаблоны оформления',
    subtitle: 'Темы и стили сайта. Runtime-модули управляются в «Менеджере модулей».',
    empty: 'Загрузите ZIP-шаблон оформления или включите встроенный шаблон.',
    uploadLabel: 'Загрузить шаблон',
  },
  module: {
    title: 'Старые модули (SiteRuntime)',
    subtitle: 'Устаревшие ZIP-модули. Для новых модулей используйте «Менеджер модулей».',
    empty: 'Загрузите ZIP-пакет старого модуля SiteRuntime.',
    uploadLabel: 'Загрузить старый модуль',
  },
  script: {
    title: 'Скрипты',
    subtitle: 'Отдельные JS-пакеты старой системы шаблонов.',
    empty: 'Загрузите ZIP-пакет со скриптом.',
    uploadLabel: 'Загрузить скрипт',
  },
};

function capabilities(t: SiteTemplate): string[] {
  const list = t.manifest?.capabilities;
  return Array.isArray(list) ? list.filter((c) => typeof c === 'string') : [];
}

function hasHome(t: SiteTemplate): boolean {
  return Boolean(t.urls?.home || t.manifest?.entry?.home);
}

function Toggle({
  checked,
  onChange,
  disabled,
  title,
}: {
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={title}
      title={title}
      disabled={disabled}
      onClick={onChange}
      style={{
        position: 'relative',
        width: 44,
        height: 25,
        flexShrink: 0,
        borderRadius: 999,
        border: '1px solid ' + (checked ? 'var(--primary)' : 'var(--outline)'),
        background: checked ? 'var(--primary)' : 'var(--container)',
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.6 : 1,
        transition: 'background 0.18s ease, border-color 0.18s ease',
        padding: 0,
      }}
    >
      <span
        style={{
          position: 'absolute',
          top: 3,
          left: checked ? 22 : 3,
          width: 17,
          height: 17,
          borderRadius: '50%',
          background: checked ? 'var(--on-primary)' : 'var(--muted)',
          transition: 'left 0.18s ease',
        }}
      />
    </button>
  );
}

function Chip({ children, tone }: { children: ReactNode; tone?: 'on' | 'off' | 'accent' }) {
  const bg =
    tone === 'on'
      ? 'var(--success-bg)'
      : tone === 'off'
      ? 'var(--container)'
      : tone === 'accent'
      ? 'var(--primary-container)'
      : 'var(--low)';
  const color =
    tone === 'on'
      ? 'var(--success)'
      : tone === 'off'
      ? 'var(--muted)'
      : tone === 'accent'
      ? 'var(--on-container)'
      : 'var(--muted)';
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        padding: '2px 8px',
        borderRadius: 999,
        background: bg,
        color,
        fontSize: 10.5,
        fontWeight: 650,
        letterSpacing: '0.02em',
        whiteSpace: 'nowrap',
      }}
    >
      {children}
    </span>
  );
}

export function AdminTemplatesPanel({ allowedTypes = ['template', 'script'] }: AdminTemplatesPanelProps = {}) {
  const [items, setItems] = useState<SiteTemplate[]>([]);
  const [allowScripts, setAllowScripts] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [applyHome, setApplyHome] = useState<Record<string, boolean>>({});
  const fileRef = useRef<HTMLInputElement>(null);
  const activeFilter: Filter = allowedTypes.length === 1 ? allowedTypes[0] : filter;
  const meta = activeFilter === 'all' ? SECTION_META.all : SECTION_META[activeFilter];

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchTemplatesAdmin();
      setItems(data.templates || []);
      setAllowScripts(Boolean(data.allowScripts));
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось загрузить список шаблонов'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const allowedKey = allowedTypes.join(',');
  const inSection = (t: SiteTemplate) => allowedTypes.includes(t.type as OnlyType);

  const filtered = useMemo(
    () => items.filter((t) => inSection(t) && (activeFilter === 'all' ? true : t.type === activeFilter)),
    // allowedKey меняется только при смене набора типов раздела.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, activeFilter, allowedKey]
  );

  const counts = useMemo(
    () => ({
      all: items.filter(inSection).length,
      template: items.filter((t) => t.type === 'template' && inSection(t)).length,
      module: items.filter((t) => t.type === 'module' && inSection(t)).length,
      script: items.filter((t) => t.type === 'script' && inSection(t)).length,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, allowedKey]
  );

  async function refreshSite() {
    try {
      await reloadTemplates();
    } catch {
      /* ignore */
    }
  }

  async function handleToggle(t: SiteTemplate) {
    setBusy(`toggle:${t.id}`);
    try {
      const res = await setTemplateEnabled(t.id, !t.is_enabled);
      setItems((prev) => prev.map((x) => (x.id === t.id ? { ...x, ...res.template } : x)));
      toast.success(
        res.template.is_enabled
          ? `«${t.name}» включён для всего сайта`
          : `«${t.name}» выключен`
      );
      await refreshSite();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось переключить шаблон'));
    } finally {
      setBusy(null);
    }
  }

  async function handleActivate(t: SiteTemplate) {
    setBusy(`activate:${t.id}`);
    try {
      await activateSiteTemplate(t.id, Boolean(applyHome[t.id]));
      setItems((prev) =>
        prev.map((x) => ({
          ...x,
          is_active: x.id === t.id,
        }))
      );
      toast.success(`Шаблон «${t.name}» активирован для всего сайта`);
      await refreshSite();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось активировать шаблон'));
    } finally {
      setBusy(null);
    }
  }

  async function handleDeactivate(t: SiteTemplate) {
    setBusy(`deactivate:${t.id}`);
    try {
      await deactivateSiteTemplate(t.id);
      setItems((prev) => prev.map((x) => ({ ...x, is_active: false })));
      toast.success(`Шаблон «${t.name}» больше не активен`);
      await refreshSite();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось снять активность'));
    } finally {
      setBusy(null);
    }
  }

  async function handleDelete(t: SiteTemplate) {
    if (!window.confirm(`Удалить пакет «${t.name}» и все его файлы?`)) return;
    setBusy(`delete:${t.id}`);
    try {
      await deleteSiteTemplate(t.id);
      setItems((prev) => prev.filter((x) => x.id !== t.id));
      toast.success(`Пакет «${t.name}» удалён`);
      await refreshSite();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось удалить пакет'));
    } finally {
      setBusy(null);
    }
  }

  async function handleScriptsToggle() {
    setBusy('scripts');
    try {
      const res = await updateTemplateScriptSettings(!allowScripts);
      setAllowScripts(res.allowScripts);
      toast.success(
        res.allowScripts
          ? 'Исполнение скриптов шаблонов включено'
          : 'Исполнение скриптов шаблонов выключено'
      );
      await refreshSite();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось изменить настройку'));
    } finally {
      setBusy(null);
    }
  }

  async function handleUpload(file: File | null) {
    if (!file) return;
    setBusy('upload');
    try {
      // Страховка: если сюда попал архив модуля, отправляем его в нужный раздел.
      if (await isRuntimeModuleZip(file)) {
        const res = await moduleApi.installModule<{ module?: { name?: string } }>(file);
        toast.success(`Модуль «${res?.module?.name ?? file.name}» установлен в разделе «Модули»`);
        await loadActiveModules();
        return;
      }
      if (await isLegacyModuleZip(file)) {
        toast.error('Старые модули загружаются в разделе «Модули»');
        return;
      }

      const res = await uploadTemplatePackage(
        file,
        activeFilter === 'all' ? undefined : activeFilter as OnlyType
      );
      toast.success(res.message ?? `Пакет «${res.template.name}» установлен`);
      await load();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось установить пакет'));
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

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
            <Puzzle size={22} />
          </span>
          <div style={{ minWidth: 0 }}>
            <p className="ok-eyebrow">Системное</p>
            <h1 style={{ fontSize: 26 }}>{meta.title}</h1>
            <p>{meta.subtitle}</p>
          </div>
        </div>
        <div className="ok-toolbar">
          <button type="button" className="btn btn-outline" onClick={load} disabled={loading}>
            <RefreshCw size={16} /> Обновить
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => fileRef.current?.click()}
            disabled={busy === 'upload'}
          >
            <Upload size={16} /> {busy === 'upload' ? 'Загрузка…' : meta.uploadLabel}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".zip,application/zip"
            hidden
            onChange={(e) => handleUpload(e.target.files?.[0] ?? null)}
          />
        </div>
      </div>

      {/* Глобальный предохранитель скриптов legacy-пакетов. */}
      <section
        className="ok-panel"
        style={{
          marginBottom: 14,
          display: 'flex',
          alignItems: 'center',
          gap: 14,
          flexWrap: 'wrap',
          borderColor: allowScripts ? 'var(--warning)' : 'var(--outline)',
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
            background: allowScripts ? 'var(--warning-bg)' : 'var(--low)',
            color: allowScripts ? 'var(--warning)' : 'var(--muted)',
          }}
        >
          {allowScripts ? <ShieldAlert size={20} /> : <ShieldCheck size={20} />}
        </span>
        <div style={{ flex: 1, minWidth: 220 }}>
          <p style={{ fontSize: 14, fontWeight: 650, color: 'var(--text)' }}>
            Исполнение скриптов шаблонов
          </p>
          <p style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 3, lineHeight: 1.55 }}>
            Разрешает выполнять JavaScript из старых ZIP-шаблонов и скриптов у всех
            посетителей сайта. Новые модули этим не управляются — у них свой контракт
            и включение в разделе «Модули». Включайте только для проверенных пакетов.
          </p>
        </div>
        <Toggle
          checked={allowScripts}
          onChange={handleScriptsToggle}
          disabled={busy === 'scripts'}
          title="Разрешить JS legacy-шаблонов"
        />
      </section>

      {/* Фильтры внутри раздела */}
      {allowedTypes.length > 1 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
            marginBottom: 14,
          }}
        >
          {([
            ['all', 'Все', counts.all],
            ...allowedTypes.map((key) => [
              key,
              key === 'template' ? 'Шаблоны' : key === 'script' ? 'Скрипты' : 'Старые модули',
              counts[key],
            ]),
          ] as Array<[Filter, string, number]>).map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={filter === key ? 'ok-chip selected' : 'ok-chip'}
              style={{ cursor: 'pointer' }}
            >
              {label}
              <span style={{ opacity: 0.65, marginLeft: 5 }}>{count}</span>
            </button>
          ))}
        </div>
      )}

      {loading ? (
        <section className="ok-panel" style={{ color: 'var(--muted)' }}>
          Загрузка…
        </section>
      ) : filtered.length === 0 ? (
        <section className="ok-empty-state">
          <FileArchive size={40} />
          <h3>Пока ничего нет</h3>
          <p>{meta.empty}</p>
        </section>
      ) : (
        <div
          style={{
            display: 'grid',
            gap: 14,
            gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))',
            alignItems: 'stretch',
          }}
        >
          {filtered.map((t) => {
            const builtin = t.source === 'builtin';
            const active = t.is_active;
            const disabled = !t.is_enabled;
            const caps = capabilities(t);
            const home = hasHome(t);
            const isTemplate = t.type === 'template';
            const Icon = builtin ? Layers : Package;

            return (
              <section
                key={t.id}
                className="ok-panel"
                style={{
                  padding: 16,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                  borderColor: active ? 'var(--primary)' : undefined,
                  boxShadow: active ? '0 0 0 1px var(--primary) inset' : undefined,
                  opacity: disabled ? 0.78 : 1,
                  minWidth: 0,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 11 }}>
                  <span
                    style={{
                      width: 42,
                      height: 42,
                      flexShrink: 0,
                      display: 'grid',
                      placeItems: 'center',
                      borderRadius: 13,
                      background: active ? 'var(--primary-container)' : 'var(--low)',
                      color: active ? 'var(--on-container)' : 'var(--muted)',
                    }}
                  >
                    <Icon size={20} />
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 7,
                        flexWrap: 'wrap',
                      }}
                    >
                      <strong style={{ fontSize: 15, color: 'var(--text)' }}>{t.name}</strong>
                      <Chip>{t.version}</Chip>
                      {builtin && <Chip tone="accent">встроенный</Chip>}
                      {active && <Chip tone="on">активен</Chip>}
                      {disabled && <Chip tone="off">выключен</Chip>}
                    </div>
                    <p
                      style={{
                        fontSize: 12.5,
                        color: 'var(--muted)',
                        marginTop: 5,
                        lineHeight: 1.55,
                        overflowWrap: 'anywhere',
                      }}
                    >
                      {t.description || (isTemplate ? 'Шаблон оформления' : t.type === 'script' ? 'Скрипт-расширение' : 'Модуль расширения')}
                    </p>
                  </div>
                  <Toggle
                    checked={t.is_enabled}
                    onChange={() => handleToggle(t)}
                    disabled={busy === `toggle:${t.id}`}
                    title={t.is_enabled ? 'Выключить для всего сайта' : 'Включить для всего сайта'}
                  />
                </div>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    flexWrap: 'wrap',
                    fontSize: 11,
                    color: 'var(--muted)',
                  }}
                >
                  <span style={{ fontWeight: 650, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    {isTemplate ? 'Шаблон' : t.type === 'script' ? 'Скрипт' : 'Модуль'}
                  </span>
                  {t.author && <span>· {t.author}</span>}
                  {caps.map((c) => (
                    <Chip key={c}>{c}</Chip>
                  ))}
                </div>

                <div
                  style={{
                    marginTop: 'auto',
                    paddingTop: 10,
                    borderTop: '1px solid var(--outline)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    flexWrap: 'wrap',
                  }}
                >
                  {isTemplate &&
                    (active ? (
                      <button
                        type="button"
                        className="btn btn-outline"
                        onClick={() => handleDeactivate(t)}
                        disabled={busy === `deactivate:${t.id}`}
                      >
                        <Power size={15} /> Снять активность
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => handleActivate(t)}
                        disabled={!t.is_enabled || busy === `activate:${t.id}`}
                        title={!t.is_enabled ? 'Сначала включите шаблон' : undefined}
                      >
                        <Play size={15} /> Активировать
                      </button>
                    ))}

                  {!builtin && (
                    <button
                      type="button"
                      className="btn btn-outline"
                      onClick={() => handleDelete(t)}
                      disabled={busy === `delete:${t.id}`}
                      style={{ color: 'var(--error)', borderColor: 'var(--error)' }}
                    >
                      <Trash2 size={15} /> Удалить
                    </button>
                  )}

                  {isTemplate && home && (
                    <label
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: 12,
                        color: 'var(--muted)',
                        cursor: 'pointer',
                      }}
                      title="При активации заменить конфигурацию главной страницы"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(applyHome[t.id])}
                        onChange={(e) =>
                          setApplyHome((prev) => ({ ...prev, [t.id]: e.target.checked }))
                        }
                      />
                      <Home size={13} /> home.json
                    </label>
                  )}

                  {active && (
                    <span
                      style={{
                        marginLeft: 'auto',
                        fontSize: 11.5,
                        fontWeight: 650,
                        color: 'var(--primary)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                      }}
                    >
                      <Power size={13} /> на сайте
                    </span>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}

      <section
        className="ok-panel"
        style={{ marginTop: 16, display: 'flex', gap: 11, alignItems: 'flex-start' }}
      >
        <AlertTriangle size={18} style={{ flexShrink: 0, color: 'var(--warning)', marginTop: 2 }} />
        <div style={{ fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.65 }}>
          <p style={{ fontWeight: 650, color: 'var(--text)' }}>Как это работает</p>
          <p style={{ marginTop: 4 }}>
            Встроенные шаблоны — это темы движка. Их можно выключить для всего сайта: тогда
            тема исчезнет из выбора у пользователей, а активным станет первый доступный шаблон.
          </p>
          <p style={{ marginTop: 4 }}>
            Загруженный ZIP устанавливается выключенным. Включите его переключателем, затем
            нажмите «Активировать», чтобы применить оформление (CSS, токены, JS) ко всему сайту.
            Модули и скрипты включаются переключателем и работают параллельно, без активации.
          </p>
          <p style={{ marginTop: 4 }}>
            Максимум один активный шаблон. Пакеты хранятся в{' '}
            <code>server/uploads/templates/&lt;id&gt;</code>, JS выполняется только при включённом
            предохранителе выше.
          </p>
        </div>
      </section>
    </div>
  );
}

export default AdminTemplatesPanel;
