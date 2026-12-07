/* eslint-disable react-refresh/only-export-components -- rule only affects dev Fast Refresh; splitting exports is a separate refactor */
/**
 * Загрузка и применение шаблонов сайта (schemaVersion 2).
 *
 * Фронтенд получает с сервера:
 *  - активный шаблон (встроенная тема или загруженный пакет);
 *  - список включённых модулей;
 *  - доступные темы и глобальный флаг исполнения скриптов.
 *
 * Применение:
 *  - `data-template` / `data-template-theme` на <html>;
 *  - CSS-файл шаблона через <link id="site-template-css">;
 *  - CSS-токены через <style id="site-template-tokens">;
 *  - JS-модули через <script type="module" data-site-template-script>;
 *  - запуск window.SiteRuntime (moduleRuntime) и монтаж слотов.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { bootRuntime, installGlobalRuntime, mountAllSlots } from './moduleRuntime';
import { isAllowedAssetUrl } from './url';

export interface TemplateManifestEntry {
  css?: string;
  tokens?: string;
  script?: string;
  home?: string;
  preview?: string;
}

export interface TemplateManifest {
  schemaVersion?: number;
  builtin?: boolean;
  theme?: string | null;
  lockTheme?: boolean;
  capabilities?: string[];
  slots?: string[];
  settings?: Array<{
    key: string;
    label?: string;
    type?: string;
    default?: unknown;
    options?: unknown[];
    description?: string;
  }>;
  entry?: TemplateManifestEntry;
  preview?: string | null;
  homepage?: string;
  docs?: string;
  [key: string]: unknown;
}

export interface SiteTemplate {
  id: string;
  name: string;
  version: string;
  type: 'template' | 'module' | string;
  description: string;
  author: string;
  manifest: TemplateManifest;
  is_active: boolean;
  is_enabled: boolean;
  source: 'builtin' | 'upload' | string;
  sort_order: number;
  installed_at?: string;
  urls: {
    css?: string;
    tokens?: string;
    script?: string;
    home?: string;
    preview?: string;
  };
}

export interface TemplateRuntimeConfig {
  engineVersion: string;
  allowScripts: boolean;
  defaultTheme: string;
  themes: string[];
  template: SiteTemplate | null;
  modules: SiteTemplate[];
  scripts: SiteTemplate[];
  enabled: SiteTemplate[];
}

declare global {
  interface Window {
    __SITE_TEMPLATE_CONFIG__?: TemplateRuntimeConfig;
  }
}

const FALLBACK_CONFIG: TemplateRuntimeConfig = {
  engineVersion: '2.0.0',
  allowScripts: false,
  defaultTheme: 'light',
  themes: ['light', 'graphite', 'slate'],
  template: null,
  modules: [],
  scripts: [],
  enabled: [],
};

let cachedConfig: TemplateRuntimeConfig | null = null;
/** Общий in-flight запрос: ранний bootstrap и провайдер не дублируют fetch. */
let inFlightConfig: Promise<TemplateRuntimeConfig> | null = null;
/** Обещание первого применения — провайдер ждёт его, а не запрашивает заново. */
let initialApply: Promise<TemplateRuntimeConfig> | null = null;
/** URL токенов активного шаблона: у light/dark могут быть разные значения. */
let activeTokenUrl: string | null = null;

export function getCachedTemplateConfig(): TemplateRuntimeConfig | null {
  return cachedConfig ?? (typeof window !== 'undefined' ? window.__SITE_TEMPLATE_CONFIG__ ?? null : null);
}

/** Публичный запрос конфигурации шаблонов (без авторизации). */
export function fetchTemplateConfig(): Promise<TemplateRuntimeConfig> {
  if (!inFlightConfig) {
    inFlightConfig = requestTemplateConfig().finally(() => {
      inFlightConfig = null;
    });
  }
  return inFlightConfig;
}

async function requestTemplateConfig(): Promise<TemplateRuntimeConfig> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch('/api/templates/active', {
      credentials: 'include',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) return { ...FALLBACK_CONFIG };
    const data = (await res.json()) as Partial<TemplateRuntimeConfig>;
    return {
      engineVersion: data.engineVersion || FALLBACK_CONFIG.engineVersion,
      allowScripts: Boolean(data.allowScripts),
      defaultTheme: data.defaultTheme || FALLBACK_CONFIG.defaultTheme,
      themes: Array.isArray(data.themes) && data.themes.length ? data.themes : FALLBACK_CONFIG.themes,
      template: data.template ?? null,
      modules: Array.isArray(data.modules) ? data.modules : [],
      scripts: Array.isArray(data.scripts) ? data.scripts : [],
      enabled: Array.isArray(data.enabled) ? data.enabled : [],
    };
  } catch {
    return { ...FALLBACK_CONFIG };
  } finally {
    clearTimeout(timeout);
  }
}

/** Ограничения тем для ThemeProvider. */
export function getThemeConstraints(): {
  themes: string[];
  defaultTheme: string;
  lockTheme: boolean;
} {
  const cfg = getCachedTemplateConfig();
  if (!cfg) {
    return { themes: ['light', 'graphite', 'slate'], defaultTheme: 'light', lockTheme: false };
  }
  const theme = cfg.template?.manifest?.theme;
  return {
    themes: cfg.themes.length ? cfg.themes : ['light', 'graphite', 'slate'],
    defaultTheme: cfg.defaultTheme || 'light',
    lockTheme: Boolean(cfg.template?.manifest?.lockTheme && theme),
  };
}

/* ------------------------------------------------------------------ */
/*  Применение к DOM                                                   */
/* ------------------------------------------------------------------ */

function removeById(id: string): void {
  const el = document.getElementById(id);
  if (el) el.remove();
}

function removeTemplateScripts(): void {
  document
    .querySelectorAll<HTMLScriptElement>('script[data-site-template-script]')
    .forEach((el) => el.remove());
}

function withVersion(url: string, version: string): string {
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}v=${encodeURIComponent(version || '1')}`;
}

function addStylesheet(url: string, version: string): void {
  if (!isAllowedAssetUrl(url)) return;
  removeById('site-template-css');
  const link = document.createElement('link');
  link.id = 'site-template-css';
  link.rel = 'stylesheet';
  link.href = withVersion(url, version);
  document.head.appendChild(link);
}

function themeKeyForTokens(): string {
  const theme = document.documentElement.getAttribute('data-theme') || 'light';
  return theme === 'graphite' || theme === 'slate' || theme === 'dark' ? 'dark' : 'light';
}

function sanitizeTokenValue(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || /[;{}<>]/.test(trimmed)) return null;
  return trimmed;
}

let tokenSeq = 0;

async function applyTokens(url: string): Promise<void> {
  const seq = ++tokenSeq;
  if (!isAllowedAssetUrl(url)) return;
  try {
    const res = await fetch(url, { credentials: 'include', cache: 'no-store' });
    if (!res.ok || seq !== tokenSeq) return;
    const json = (await res.json()) as Record<string, unknown>;
    if (!json || typeof json !== 'object' || seq !== tokenSeq) return;

    const nested = Object.values(json).some(
      (v) => v && typeof v === 'object' && !Array.isArray(v)
    );
    const source = nested
      ? ((json[themeKeyForTokens()] ??
          json.dark ??
          json.light ??
          json.default ??
          {}) as Record<string, unknown>)
      : json;

    const decls = Object.entries(source)
      .filter(([key]) => key.startsWith('--'))
      .map(([key, value]) => {
        const safe = sanitizeTokenValue(value);
        return safe ? `${key}: ${safe};` : '';
      })
      .filter(Boolean)
      .join('\n');

    if (seq !== tokenSeq) return;
    removeById('site-template-tokens');
    if (!decls) return;
    const style = document.createElement('style');
    style.id = 'site-template-tokens';
    style.textContent = `:root, html[data-theme] {\n${decls}\n}`;
    document.head.appendChild(style);
  } catch {
    /* токены не критичны */
  }
}

/** Смена темы меняет набор токенов — перечитываем их из того же файла. */
function reapplyThemeTokens(): void {
  if (!activeTokenUrl) return;
  void applyTokens(activeTokenUrl);
}

if (typeof window !== 'undefined') {
  window.addEventListener('site:theme-changed', reapplyThemeTokens);
}

function addModuleScript(template: SiteTemplate): void {
  if (!template.urls.script || !isAllowedAssetUrl(template.urls.script)) return;
  const script = document.createElement('script');
  script.type = 'module';
  script.dataset.siteTemplateScript = template.id;
  script.src = withVersion(template.urls.script, template.version);
  script.onerror = () => {
    console.warn(`[SiteRuntime] не удалось загрузить скрипт шаблона/модуля: ${template.id}`);
  };
  document.body.appendChild(script);
}

function templateInfo(t: SiteTemplate) {
  return {
    id: t.id,
    name: t.name,
    version: t.version,
    type: t.type,
    manifest: (t.manifest ?? {}) as Record<string, unknown>,
  };
}

function settingsDefaults(t: SiteTemplate | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const list = t?.manifest?.settings;
  if (Array.isArray(list)) {
    for (const item of list) {
      if (item && typeof item.key === 'string') out[item.key] = item.default ?? null;
    }
  }
  return out;
}

/**
 * Применяет конфигурацию к DOM и запускает runtime.
 *
 * Вызовы сериализуются: ранний bootstrap и провайдер могут стартовать почти
 * одновременно, а внутри есть `await` (токены). Без очереди два прохода
 * успевали вставить по тегу script и продублировать монтаж слотов.
 * `seq` отбрасывает устаревший проход, если уже начался более новый.
 */
let applySeq = 0;
let applyQueue: Promise<void> = Promise.resolve();

export function applyTemplateConfig(config: TemplateRuntimeConfig): Promise<void> {
  if (typeof document === 'undefined') return Promise.resolve();
  const seq = ++applySeq;

  const run = async (): Promise<void> => {
    if (seq !== applySeq) return;
    installGlobalRuntime();

    cachedConfig = config;
    window.__SITE_TEMPLATE_CONFIG__ = config;

    const root = document.documentElement;
    root.setAttribute('data-engine-version', config.engineVersion || '2.0.0');

    removeTemplateScripts();
    removeById('site-template-css');
    removeById('site-template-tokens');

    const template = config.template;
    const tokenUrl = template?.urls?.tokens
      ? withVersion(template.urls.tokens, template.version)
      : null;
    activeTokenUrl = tokenUrl;
    if (template) {
      root.setAttribute('data-template', template.id);
      const theme = template.manifest?.theme;
      if (theme) root.setAttribute('data-template-theme', theme);
      else root.removeAttribute('data-template-theme');

      if (template.urls.css) addStylesheet(template.urls.css, template.version);
      if (tokenUrl) await applyTokens(tokenUrl);
      // Пока грузились токены, мог начаться более новый проход — уступаем ему.
      if (seq !== applySeq) return;

      if (config.allowScripts && template.urls.script) addModuleScript(template);
    } else {
      root.removeAttribute('data-template');
      root.removeAttribute('data-template-theme');
    }

    if (config.allowScripts) {
      for (const mod of config.modules) {
        if (mod.urls?.script) addModuleScript(mod);
      }
      for (const script of config.scripts) {
        if (script.urls?.script) addModuleScript(script);
      }
    }

    bootRuntime({
      template: template ? templateInfo(template) : null,
      settings: settingsDefaults(template),
    });

    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => mountAllSlots());
    }

    window.dispatchEvent(
      new CustomEvent('site:templates-changed', { detail: config })
    );
  };

  applyQueue = applyQueue.then(run, run);
  return applyQueue;
}

/**
 * Ранний bootstrap: вызывается из main.tsx до первого рендера, чтобы
 * применить тему/шаблон без «вспышки» стандартного оформления.
 * Провайдер переиспользует это обещание и не делает второй запрос.
 */
export function applyActiveTemplate(): Promise<TemplateRuntimeConfig> {
  if (!initialApply) {
    initialApply = fetchTemplateConfig().then(async (config) => {
      await applyTemplateConfig(config);
      return config;
    });
  }
  return initialApply;
}

/** Перечитать конфигурацию с сервера (после действий в админке). */
export async function reloadTemplates(): Promise<TemplateRuntimeConfig> {
  const config = await fetchTemplateConfig();
  await applyTemplateConfig(config);
  return config;
}

/* ------------------------------------------------------------------ */
/*  React-провайдер                                                    */
/* ------------------------------------------------------------------ */

interface TemplatesContextValue {
  config: TemplateRuntimeConfig;
  loading: boolean;
  reload: () => Promise<void>;
}

const TemplatesContext = createContext<TemplatesContextValue | null>(null);

export function TemplatesProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<TemplateRuntimeConfig>(
    () => getCachedTemplateConfig() ?? FALLBACK_CONFIG
  );
  const [loading, setLoading] = useState(!getCachedTemplateConfig());

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const next = await reloadTemplates();
      setConfig(next);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const onChange = (event: Event) => {
      const detail = (event as CustomEvent<TemplateRuntimeConfig>).detail;
      if (detail) setConfig(detail);
    };
    window.addEventListener('site:templates-changed', onChange);

    const ready = getCachedTemplateConfig();
    if (ready) {
      // Конфиг уже применён в main.tsx — просто синхронизируем состояние.
      setConfig(ready);
      setLoading(false);
    } else if (initialApply) {
      // Ранний bootstrap уже идёт: ждём его, второй запрос не нужен.
      initialApply
        .then((next) => {
          if (!cancelled) setConfig(next);
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    } else {
      reload().catch(() => setLoading(false));
    }

    return () => {
      cancelled = true;
      window.removeEventListener('site:templates-changed', onChange);
    };
  }, [reload]);

  const value = useMemo<TemplatesContextValue>(
    () => ({ config, loading, reload }),
    [config, loading, reload]
  );

  return <TemplatesContext.Provider value={value}>{children}</TemplatesContext.Provider>;
}

export function useTemplates(): TemplatesContextValue {
  const ctx = useContext(TemplatesContext);
  if (!ctx) {
    throw new Error('useTemplates must be used within TemplatesProvider');
  }
  return ctx;
}
