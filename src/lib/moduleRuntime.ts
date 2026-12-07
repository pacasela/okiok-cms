import type { LegacyAny } from '@/lib/legacyTypes';
/**
 * Runtime модулей и шаблонов.
 *
 * Модуль — это ES-модуль из ZIP-пакета, который регистрирует себя через
 * `window.SiteRuntime.registerModule({...})`. Runtime даёт модулям:
 *  - слоты (`data-site-slot`) для вставки контента в интерфейс;
 *  - события маршрутизации (`onRoute`), шину событий (`events`);
 *  - доступ к API с текущим токеном (`api`), настройкам шаблона и route.
 *
 * Runtime не зависит от React: React-компонент `<TemplateSlot>` лишь
 * монтирует/размонтирует слот, а вся логика живёт здесь.
 */

export interface SiteRuntimeRoute {
  path: string;
  query: URLSearchParams;
  hash: string;
}

export interface SiteRuntimeTemplateInfo {
  id: string;
  name: string;
  version: string;
  type: string;
  manifest: Record<string, unknown>;
}

export interface SiteRuntimeModuleContext {
  template: SiteRuntimeTemplateInfo | null;
  route: SiteRuntimeRoute;
  settings: Record<string, unknown>;
  /** Обёртка над fetch: добавляет /api и Bearer-токен. */
  api: (path: string, init?: RequestInit) => Promise<Response>;
}

export type SlotRenderer = (
  el: HTMLElement,
  ctx: SiteRuntimeModuleContext
) => void | (() => void);

export interface SiteRuntimeModuleDefinition {
  id: string;
  /** Слот → рендерер. `'*'` — вызов для любого слота. */
  slots?: Record<string, SlotRenderer | SlotRenderer[]>;
  onReady?: (ctx: SiteRuntimeModuleContext) => void | (() => void);
  onRoute?: (ctx: SiteRuntimeModuleContext) => void;
  onEvent?: (name: string, detail: unknown) => void;
}

interface RegisteredModule extends SiteRuntimeModuleDefinition {
  readyCleanup?: () => void;
}

const registry = new Map<string, RegisteredModule>();
const slotCleanups = new WeakMap<HTMLElement, Array<() => void>>();
const listeners = new Map<string, Set<(detail: unknown) => void>>();

let booted = false;
let currentTemplate: SiteRuntimeTemplateInfo | null = null;
let templateSettings: Record<string, unknown> = {};

export function getRoute(): SiteRuntimeRoute {
  // History API: путь и query берём из pathname/search; hash оставляем для
  // совместимости и якорей на странице.
  const raw = typeof window === 'undefined' ? '/' : `${window.location.pathname}${window.location.search}`;
  const [pathPart, queryPart] = raw.split('?');
  return {
    path: pathPart || '/',
    query: new URLSearchParams(queryPart ?? ''),
    hash: typeof window === 'undefined' ? '' : window.location.hash,
  };
}

export function getAuthToken(): string | null {
  try {
    return localStorage.getItem('board_token');
  } catch {
    return null;
  }
}

export function api(path: string, init: RequestInit = {}): Promise<Response> {
  const token = getAuthToken();
  const headers = new Headers(init.headers ?? {});
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return fetch(`/api${normalized}`, {
    credentials: 'include',
    ...init,
    headers,
  });
}

function buildContext(): SiteRuntimeModuleContext {
  return {
    template: currentTemplate,
    route: getRoute(),
    settings: templateSettings,
    api,
  };
}

export function emit(name: string, detail?: unknown): void {
  const set = listeners.get(name);
  if (set) {
    for (const cb of Array.from(set)) {
      try {
        cb(detail);
      } catch (err) {
        console.warn(`[SiteRuntime] event "${name}" listener failed`, err);
      }
    }
  }
  for (const mod of registry.values()) {
    try {
      mod.onEvent?.(name, detail);
    } catch (err) {
      console.warn(`[SiteRuntime] module "${mod.id}" onEvent failed`, err);
    }
  }
}

export function on(name: string, cb: (detail: unknown) => void): () => void {
  let set = listeners.get(name);
  if (!set) {
    set = new Set();
    listeners.set(name, set);
  }
  set.add(cb);
  return () => set?.delete(cb);
}

function slotNamesFor(mod: RegisteredModule, name: string): SlotRenderer[] {
  if (!mod.slots) return [];
  const out: SlotRenderer[] = [];
  const push = (value: SlotRenderer | SlotRenderer[] | undefined) => {
    if (Array.isArray(value)) out.push(...value);
    else if (typeof value === 'function') out.push(value);
  };
  push(mod.slots[name]);
  push(mod.slots['*']);
  return out;
}

/** Монтирует все рендереры модулей в конкретный слот-элемент. */
export function mountSlot(name: string, el: HTMLElement): void {
  unmountSlot(el);
  const cleanups: Array<() => void> = [];
  const ctx = buildContext();

  for (const mod of registry.values()) {
    for (const render of slotNamesFor(mod, name)) {
      try {
        const cleanup = render(el, ctx);
        if (typeof cleanup === 'function') cleanups.push(cleanup);
      } catch (err) {
        console.warn(`[SiteRuntime] module "${mod.id}" slot "${name}" failed`, err);
      }
    }
  }

  slotCleanups.set(el, cleanups);
  el.dataset.siteMounted = '1';
}

export function unmountSlot(el: HTMLElement): void {
  const cleanups = slotCleanups.get(el);
  if (cleanups) {
    for (const fn of cleanups) {
      try {
        fn();
      } catch {
        /* ignore */
      }
    }
  }
  slotCleanups.delete(el);
  delete el.dataset.siteMounted;
}

/** Монтирует все слоты, размеченные в DOM как data-site-slot. */
export function mountAllSlots(): void {
  if (typeof document === 'undefined') return;
  document.querySelectorAll<HTMLElement>('[data-site-slot]').forEach((el) => {
    const name = el.dataset.siteSlot;
    if (!name) return;
    mountSlot(name, el);
  });
}

export function registerModule(def: SiteRuntimeModuleDefinition): void {
  if (!def || typeof def.id !== 'string' || !def.id.trim()) {
    console.warn('[SiteRuntime] registerModule: id is required');
    return;
  }
  const mod: RegisteredModule = { ...def };
  registry.set(mod.id, mod);

  if (booted) {
    try {
      const ctx = buildContext();
      const cleanup = mod.onReady?.(ctx);
      if (typeof cleanup === 'function') mod.readyCleanup = cleanup;
      // Модуль, загрузившийся после старта приложения, сразу получает
      // текущий маршрут — иначе onRoute сработал бы только после перехода.
      mod.onRoute?.(ctx);
    } catch (err) {
      console.warn(`[SiteRuntime] module "${mod.id}" onReady failed`, err);
    }
    mountAllSlots();
  }
}

export function unregisterModule(id: string): void {
  const mod = registry.get(id);
  if (!mod) return;
  mod.readyCleanup?.();
  registry.delete(id);
  mountAllSlots();
}

/** Уведомить модули о смене маршрута. */
export function notifyRoute(): void {
  const ctx = buildContext();
  for (const mod of registry.values()) {
    try {
      mod.onRoute?.(ctx);
    } catch (err) {
      console.warn(`[SiteRuntime] module "${mod.id}" onRoute failed`, err);
    }
  }
  mountAllSlots();
  emit('route', { path: ctx.route.path, query: ctx.route.query.toString() });
}

export interface BootOptions {
  template: SiteRuntimeTemplateInfo | null;
  settings?: Record<string, unknown>;
}

/** Запускает runtime: вызывает onReady у уже зарегистрированных модулей. */
export function bootRuntime(options: BootOptions): void {
  currentTemplate = options.template;
  templateSettings = options.settings ?? {};
  booted = true;

  for (const mod of registry.values()) {
    try {
      mod.readyCleanup?.();
      const cleanup = mod.onReady?.(buildContext());
      if (typeof cleanup === 'function') mod.readyCleanup = cleanup;
    } catch (err) {
      console.warn(`[SiteRuntime] module "${mod.id}" onReady failed`, err);
    }
  }
  mountAllSlots();
}

export function getRegisteredModules(): string[] {
  return Array.from(registry.keys());
}

export interface SiteRuntimeGlobal {
  version: string;
  registerModule: typeof registerModule;
  unregisterModule: typeof unregisterModule;
  mountSlot: typeof mountSlot;
  mountAllSlots: typeof mountAllSlots;
  on: typeof on;
  emit: typeof emit;
  api: typeof api;
  getRoute: typeof getRoute;
  /**
   * @deprecated JWT больше не экспонируется через window.SiteRuntime.
   * Всегда возвращает null; внутренний api() берёт токен из httpOnly cookie.
   */
  getToken: () => null;
  getModules: typeof getRegisteredModules;
  getTemplate: () => SiteRuntimeTemplateInfo | null;
}

export const RUNTIME_VERSION = '2.0.0';

let deprecatedTokenWarningShown = false;
function deprecatedGetToken(): null {
  if (!deprecatedTokenWarningShown) {
    deprecatedTokenWarningShown = true;
    console.warn('[SiteRuntime] getToken() устарел и больше не возвращает JWT');
  }
  return null;
}

/** Устанавливает window.SiteRuntime один раз (до загрузки скриптов шаблона). */
export function installGlobalRuntime(): SiteRuntimeGlobal {
  const existing = (window as LegacyAny).SiteRuntime as SiteRuntimeGlobal | undefined;
  if (existing && existing.version === RUNTIME_VERSION) return existing;

  const globalApi: SiteRuntimeGlobal = {
    version: RUNTIME_VERSION,
    registerModule,
    unregisterModule,
    mountSlot,
    mountAllSlots,
    on,
    emit,
    api,
    getRoute,
    getToken: deprecatedGetToken,
    getModules: getRegisteredModules,
    getTemplate: () => currentTemplate,
  };

  (window as LegacyAny).SiteRuntime = globalApi;

  if (typeof window !== 'undefined') {
    // hashchange — единственный источник правды для hash-роутера приложения.
    window.addEventListener('hashchange', () => notifyRoute());
  }

  return globalApi;
}

declare global {
  interface Window {
    SiteRuntime?: SiteRuntimeGlobal;
  }
}
