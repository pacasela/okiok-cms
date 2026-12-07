import type { LegacyAny } from '@/lib/legacyTypes';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Puzzle, RefreshCw, AlertTriangle, Upload, Trash2 } from 'lucide-react';

import { toast } from '@/components/Toast';
import {
  deleteSiteTemplate,
  fetchTemplatesAdmin,
  setTemplateEnabled,
  uploadTemplatePackage,
} from '@/lib/api';
import { loadActiveModules, moduleApi, useOkiOkModules } from '@/lib/okiokModules';
import { isLegacyModuleZip, isRuntimeModuleZip } from '@/lib/modulePackageKind';
import { reloadTemplates, type SiteTemplate } from '@/lib/templates';

interface BackendModule {
  id: string;
  name: string;
  version: string;
  description: string;
  enabled: boolean;
  frontend: { entry: string; css: string[] };
  backend: { entry: string | null; present: boolean; loaded: boolean };
  error?: string | null;
  installed_at: string | null;
  updated_at: string | null;
}

interface AdminModulesResponse {
  modules: BackendModule[];
  errors: string[];
  backendLoaded: string[];
}

interface InstallResponse {
  ok: boolean;
  restartRequired?: boolean;
  module: { id: string; name: string; version: string };
}

export function AdminModules() {
  const [data, setData] = useState<AdminModulesResponse | null>(null);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [legacy, setLegacy] = useState<SiteTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [archive, setArchive] = useState<File | null>(null);
  const [installing, setInstalling] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const frontendModules = useOkiOkModules();

  const load = useCallback(async () => {
    setLoading(true);
    // Оба списка загружаются независимо: если new runtime API недоступен,
    // старые модули всё равно должны отображаться и управляться.
    const [runtimeResult, templatesResult] = await Promise.allSettled([
      moduleApi.get<AdminModulesResponse>('/modules/admin'),
      fetchTemplatesAdmin(),
    ]);
    const runtime = runtimeResult.status === 'fulfilled' ? runtimeResult.value : null;
    const templates = templatesResult.status === 'fulfilled' ? templatesResult.value : null;
    setData(runtime);
    setLegacy((templates?.templates ?? []).filter((t) => t.type === 'module'));
    setRuntimeError(
      runtime
        ? null
        : (runtimeResult.status === 'rejected'
            ? String((runtimeResult.reason as LegacyAny)?.message ?? 'Не удалось загрузить новые модули')
            : null)
    );
    if (!runtime && !templates) {
      toast.error('Не удалось загрузить список модулей');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = useCallback(async (mod: BackendModule) => {
    setBusyId(mod.id);
    try {
      await moduleApi.patch<{ restartRequired?: boolean }>(
        `/modules/admin/${encodeURIComponent(mod.id)}`,
        { enabled: !mod.enabled }
      );
      await loadActiveModules();
      toast.success('Состояние сохранено');
      await load();
    } catch (err: LegacyAny) {
      toast.error(err?.message ?? 'Не удалось изменить состояние модуля');
    } finally {
      setBusyId(null);
    }
  }, [load]);

  const retry = useCallback(async (mod: BackendModule) => {
    setBusyId(`retry:${mod.id}`);
    try {
      const result = await moduleApi.post<{ loaded?: boolean }>(
        `/modules/admin/${encodeURIComponent(mod.id)}/retry`
      );
      toast.success(result.loaded === false
        ? 'У этого модуля нет backend — повторять нечего'
        : 'Backend модуля загружен');
      await loadActiveModules();
      await load();
    } catch (err: LegacyAny) {
      toast.error(err?.message ?? 'Не удалось повторить загрузку');
      await load();
    } finally {
      setBusyId(null);
    }
  }, [load]);

  const toggleLegacy = useCallback(async (mod: SiteTemplate) => {
    setBusyId(`legacy:${mod.id}`);
    try {
      await setTemplateEnabled(mod.id, !mod.is_enabled);
      // Без перечитания конфигурации шаблонов выключение/включение меняло
      // только запись в БД, но не само выполнение модуля в браузере.
      await reloadTemplates();
      toast.success(mod.is_enabled ? 'Старый модуль выключен' : 'Старый модуль включён');
      await load();
    } catch (err: LegacyAny) {
      toast.error(err?.message ?? 'Не удалось изменить состояние модуля');
    } finally {
      setBusyId(null);
    }
  }, [load]);

  const removeLegacy = useCallback(async (mod: SiteTemplate) => {
    if (!window.confirm(`Удалить старый модуль «${mod.name}»?`)) return;
    setBusyId(`legacy:${mod.id}`);
    try {
      await deleteSiteTemplate(mod.id);
      await reloadTemplates();
      toast.success('Старый модуль удалён');
      await load();
    } catch (err: LegacyAny) {
      toast.error(err?.message ?? 'Не удалось удалить модуль');
    } finally {
      setBusyId(null);
    }
  }, [load]);

  const install = useCallback(async () => {
    if (!archive) return;
    setInstalling(true);
    try {
      if (await isRuntimeModuleZip(archive)) {
        const result = await moduleApi.installModule<InstallResponse>(archive);
        toast.success(`Модуль «${result.module?.name ?? result.module?.id ?? '—'}» установлен`);
      } else if (await isLegacyModuleZip(archive)) {
        const result = await uploadTemplatePackage(archive, 'module');
        await reloadTemplates();
        toast.success(`Старый модуль «${result.template.name}» установлен`);
      } else {
        toast.error('Нужен ZIP с module.json (новый модуль) или manifest.json type=module (старый)');
        return;
      }
      setArchive(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      await loadActiveModules();
      await load();
    } catch (err: LegacyAny) {
      const status = err?.status ? `[${err.status}] ` : '';
      toast.error(`${status}${err?.message ?? 'Не удалось установить модуль'}`);
    } finally {
      setInstalling(false);
    }
  }, [archive, load]);

  const frontendById = new Map(frontendModules.map((m) => [m.id, m]));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <section className="ok-panel" style={{ padding: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
          <Puzzle size={20} />
          <h2 style={{ fontSize: 18, fontWeight: 700, margin: 0 }}>Модули</h2>
          <button
            type="button"
            className="btn btn-outline"
            style={{ marginLeft: 'auto', height: 34, padding: '0 12px' }}
            onClick={() => void load()}
            disabled={loading}
          >
            <RefreshCw size={14} /> Обновить
          </button>
        </div>
        <p style={{ fontSize: 13, color: 'var(--muted)', margin: 0 }}>
          Одно место для всех модулей: новые пакеты с <code>module.json</code> и старые
          SiteRuntime с <code>manifest.json</code>. Формат архива определяется автоматически.
        </p>
      </section>

      {!!runtimeError && (
        <section
          className="ok-panel"
          style={{ padding: 16, borderColor: '#b45309', display: 'flex', gap: 10 }}
        >
          <AlertTriangle size={18} style={{ color: '#b45309', flexShrink: 0 }} />
          <div style={{ fontSize: 13 }}>
            <strong>Новые модули недоступны</strong>
            <div style={{ marginTop: 4, color: 'var(--muted)' }}>{runtimeError}</div>
          </div>
        </section>
      )}

      {!!data?.errors?.length && (
        <section
          className="ok-panel"
          style={{ padding: 16, borderColor: '#b45309', display: 'flex', gap: 10 }}
        >
          <AlertTriangle size={18} style={{ color: '#b45309', flexShrink: 0 }} />
          <div style={{ fontSize: 13 }}>
            <strong>Предупреждения загрузчика</strong>
            <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
              {data.errors.map((error) => <li key={error}>{error}</li>)}
            </ul>
          </div>
        </section>
      )}

      <section className="ok-panel" style={{ padding: 20 }}>
        <h3 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 8px' }}>
          Установить модуль из ZIP
        </h3>
        <p style={{ fontSize: 12.5, color: 'var(--muted)', margin: '0 0 14px' }}>
          Архив до 20 МБ, ≤ 300 файлов. Новые модули применяют миграции и API без
          перезапуска сервера.
        </p>
        <input
          ref={fileInputRef}
          type="file"
          accept=".zip,application/zip,application/x-zip-compressed"
          style={{ display: 'none' }}
          onChange={(event) => {
            setArchive(event.target.files?.[0] ?? null);
            event.target.value = '';
          }}
        />
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-outline"
            style={{ height: 36, padding: '0 14px' }}
            onClick={() => fileInputRef.current?.click()}
            disabled={installing}
          >
            <Upload size={14} /> Выбрать ZIP…
          </button>
          {!!archive && (
            <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>
              {archive.name} · {(archive.size / 1024 / 1024).toFixed(2)} МБ
            </span>
          )}
          <button
            type="button"
            className="btn btn-primary"
            style={{ height: 36, padding: '0 14px', marginLeft: 'auto' }}
            onClick={() => void install()}
            disabled={!archive || installing}
          >
            {installing ? 'Установка…' : 'Установить'}
          </button>
        </div>
      </section>

      <section className="ok-panel" style={{ padding: 20 }}>
        <h3 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 14px' }}>
          Новые модули · OkiOk runtime
        </h3>
        {loading && !data && <p style={{ color: 'var(--muted)' }}>Загрузка…</p>}
        {!loading && !data?.modules?.length && (
          <p style={{ color: 'var(--muted)' }}>Новых модулей пока нет.</p>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {(data?.modules ?? []).map((mod) => {
            const front = frontendById.get(mod.id);
            // У frontend-only модулей backend-точки нет — это не ошибка.
            const hasBackend = mod.backend?.present ?? Boolean(mod.backend?.entry);
            const backendStatus = mod.error
              ? 'ошибка загрузки'
              : !hasBackend
                ? 'без backend'
                : (mod.backend?.loaded ? 'загружен' : 'не загружен');
            return (
              <div
                key={mod.id}
                style={{
                  border: '1px solid var(--outline)',
                  borderRadius: 14,
                  padding: 14,
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: 12,
                }}
              >
                <div style={{ minWidth: 220, flex: '1 1 260px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <strong style={{ fontSize: 14 }}>{mod.name}</strong>
                    <span className="badge">v{mod.version}</span>
                    <span className="badge">{mod.id}</span>
                  </div>
                  {!!mod.description && (
                    <p style={{ margin: '6px 0 0', fontSize: 12.5, color: 'var(--muted)' }}>
                      {mod.description}
                    </p>
                  )}
                  <div style={{ marginTop: 6, fontSize: 11.5, color: 'var(--muted)' }}>
                    backend: {backendStatus} ·
                    frontend: {front ? 'зарегистрирован' : 'ожидает загрузки'}
                  </div>
                  {!!mod.error && (
                    <div
                      style={{
                        marginTop: 8,
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: 6,
                        fontSize: 12,
                        color: '#b45309',
                      }}
                      role="alert"
                    >
                      <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                      <span>{mod.error}</span>
                    </div>
                  )}
                </div>
                {mod.enabled && (!!mod.error || (hasBackend && !mod.backend?.loaded)) && (
                  <button
                    type="button"
                    className="btn btn-outline"
                    style={{ height: 36, padding: '0 14px' }}
                    disabled={busyId === `retry:${mod.id}`}
                    onClick={() => void retry(mod)}
                    title="Повторить загрузку backend без перезапуска сервера"
                  >
                    <RefreshCw size={14} /> {busyId === `retry:${mod.id}` ? '…' : 'Повторить'}
                  </button>
                )}
                <button
                  type="button"
                  className={mod.enabled ? 'btn btn-outline' : 'btn btn-primary'}
                  style={{ height: 36, padding: '0 14px' }}
                  disabled={busyId === mod.id}
                  onClick={() => void toggle(mod)}
                >
                  {busyId === mod.id ? '…' : mod.enabled ? 'Отключить' : 'Включить'}
                </button>
              </div>
            );
          })}
        </div>
      </section>

      <section className="ok-panel" style={{ padding: 20 }}>
        <h3 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 6px' }}>
          Старые модули · SiteRuntime
        </h3>
        <p style={{ fontSize: 12.5, color: 'var(--muted)', margin: '0 0 14px' }}>
          Legacy-пакеты с <code>manifest.json</code>. Они используют другой контракт, но
          управляются здесь же, чтобы не держать отдельный раздел.
        </p>
        {!legacy.length && (
          <p style={{ color: 'var(--muted)' }}>Старых модулей пока нет.</p>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {legacy.map((mod) => (
            <div
              key={mod.id}
              style={{
                border: '1px solid var(--outline)',
                borderRadius: 14,
                padding: 14,
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: 12,
              }}
            >
              <div style={{ minWidth: 200, flex: '1 1 240px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <strong style={{ fontSize: 14 }}>{mod.name}</strong>
                  <span className="badge">v{mod.version ?? '1.0.0'}</span>
                </div>
                {!!mod.description && (
                  <p style={{ margin: '6px 0 0', fontSize: 12.5, color: 'var(--muted)' }}>
                    {mod.description}
                  </p>
                )}
              </div>
              <button
                type="button"
                className={mod.is_enabled ? 'btn btn-outline' : 'btn btn-primary'}
                style={{ height: 36, padding: '0 14px' }}
                disabled={busyId === `legacy:${mod.id}`}
                onClick={() => void toggleLegacy(mod)}
              >
                {mod.is_enabled ? 'Отключить' : 'Включить'}
              </button>
              <button
                type="button"
                className="btn btn-outline"
                style={{ height: 36, padding: '0 12px' }}
                disabled={busyId === `legacy:${mod.id}`}
                onClick={() => void removeLegacy(mod)}
                title="Удалить пакет"
              >
                <Trash2 size={15} />
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export default AdminModules;
