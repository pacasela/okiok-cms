/* eslint-disable react-refresh/only-export-components -- rule only affects dev Fast Refresh; splitting exports is a separate refactor */
/**
 * OkiOk runtime — публичный контракт для внешних модулей.
 *
 * window.SiteRuntime остаётся для старых ZIP-шаблонов. Здесь строится
 * React-ориентированный слой: модули получают React/hooks, API, роутер,
 * авторизацию, toast'ы и реестры точек расширения (слоты, страницы,
 * админ-страницы, трансформации данных).
 */

import type { LegacyAny } from '@/lib/legacyTypes';
import * as React from 'react';
import { useCallback, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';

import { toast } from '@/components/Toast';
import { getApiUrl } from '@/lib/http';
import { isAllowedAssetUrl } from '@/lib/url';
import { getToken, setToken } from '@/lib/api';
import { useRouter, navigate, matchRoute } from '@/lib/router';
import { useAuth } from '@/lib/auth';

export type OkiOkComponent = React.ComponentType<LegacyAny>;

export interface OkiOkModuleRoute {
  path: string;
  component: OkiOkComponent;
  title?: string;
  /** false — страница сама рисует AppLayout (например, админка). */
  layout?: boolean;
}

export interface OkiOkAdminPage {
  id: string;
  label: string;
  icon?: string;
  component: OkiOkComponent;
}

export interface OkiOkModuleDefinition {
  id: string;
  name?: string;
  version?: string;
  description?: string;
  slots?: Record<string, OkiOkComponent | OkiOkComponent[]>;
  transforms?: Record<string, (value: LegacyAny) => LegacyAny>;
  routes?: OkiOkModuleRoute[];
  adminPages?: OkiOkAdminPage[];
  onReady?: (ctx: { route: ReturnType<typeof getRoute> }) => void | (() => void);
  onRoute?: (ctx: { route: ReturnType<typeof getRoute> }) => void;
  onEvent?: (name: string, detail: unknown) => void;
}

export interface ActiveModuleManifest {
  id: string;
  name: string;
  version: string;
  description?: string;
  entry: string;
  css: string[];
  /** Необязательные SRI-хэши (sha256 hex) для проверки entry/css. */
  sha256?: string;
  entry_sha256?: string;
  cssIntegrity?: string[];
}

/** Таймаут для всех сетевых операций модулей (исключает «вечный» import/fetch). */
const MODULE_TIMEOUT_MS = 15000;

function moduleTimeoutSignal(): AbortSignal {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(MODULE_TIMEOUT_MS);
  }
  const controller = new AbortController();
  setTimeout(() => controller.abort(), MODULE_TIMEOUT_MS);
  return controller.signal;
}

export interface SlotApi {
  name: string;
  /** Модуль сообщает ядру: «моя площадка пустая, удали секцию целиком». */
  setEmpty: (empty: boolean) => void;
}

// ---------------------------------------------------------------------------
// API для модулей
// ---------------------------------------------------------------------------

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${getApiUrl()}${path}`, {
    method,
    credentials: 'include',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: moduleTimeoutSignal(),
  });

  if (!res.ok) {
    let message = `Ошибка запроса (${res.status})`;
    try {
      const data = await res.json();
      message = data?.error ?? data?.message ?? message;
    } catch {
      /* ignore */
    }
    throw new Error(message);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const moduleApi = {
  get<T = LegacyAny>(path: string) {
    return request<T>('GET', path);
  },
  post<T = LegacyAny>(path: string, body?: unknown) {
    return request<T>('POST', path, body);
  },
  patch<T = LegacyAny>(path: string, body?: unknown) {
    return request<T>('PATCH', path, body);
  },
  del<T = LegacyAny>(path: string) {
    return request<T>('DELETE', path);
  },
  /** Загружает файл через существующий /api/upload и возвращает публичный URL. */
  async uploadFile(file: File): Promise<string> {
    const token = getToken();
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`${getApiUrl()}/upload`, {
      method: 'POST',
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      body: form,
      signal: moduleTimeoutSignal(),
    });
    if (!res.ok) {
      let message = 'Не удалось загрузить файл';
      try {
        const data = await res.json();
        message = data?.error ?? message;
      } catch {
        /* ignore */
      }
      throw new Error(message);
    }
    const data = (await res.json()) as { url?: string };
    if (!data?.url) throw new Error('Сервер не вернул URL файла');
    return data.url;
  },
  /** Устанавливает runtime-модуль из ZIP через админский API. */
  async installModule<T = LegacyAny>(file: File): Promise<T> {
    const token = getToken();
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`${getApiUrl()}/modules/admin/install`, {
      method: 'POST',
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      body: form,
      signal: moduleTimeoutSignal(),
    });
    if (!res.ok) {
      let message = 'Не удалось установить модуль';
      try {
        const data = await res.json();
        message = data?.error ?? data?.message ?? message;
      } catch {
        /* ignore */
      }
      const err = new Error(message) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
    return (await res.json()) as T;
  },
  /** @deprecated Токен не должен экспонироваться через window.OkiOk.api. */
  getToken,
  /** @deprecated Токен не должен экспонироваться через window.OkiOk.api. */
  setToken,
};

/** Публичная часть API модулей: без JWT и его setter'а. */
const publicApi = {
  get: moduleApi.get,
  post: moduleApi.post,
  patch: moduleApi.patch,
  del: moduleApi.del,
  uploadFile: moduleApi.uploadFile,
  installModule: moduleApi.installModule,
};

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

const registry = new Map<string, OkiOkModuleDefinition>();
const cleanups = new Map<string, () => void>();
const eventListeners = new Map<string, Set<(detail: unknown) => void>>();
const subscribeListeners = new Set<() => void>();

let snapshot: OkiOkModuleDefinition[] = [];
let booted = false;

function publish() {
  snapshot = Array.from(registry.values());
  for (const listener of subscribeListeners) {
    try {
      listener();
    } catch {
      /* ignore */
    }
  }
}

function subscribe(listener: () => void) {
  subscribeListeners.add(listener);
  return () => subscribeListeners.delete(listener);
}

function getSnapshot() {
  return snapshot;
}

export function useOkiOkModules(): OkiOkModuleDefinition[] {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function getRegisteredModules(): OkiOkModuleDefinition[] {
  return snapshot;
}

export function getModuleRoutes(): OkiOkModuleRoute[] {
  return snapshot.flatMap((m) => m.routes ?? []);
}

export function getModuleAdminPages(): OkiOkAdminPage[] {
  return snapshot.flatMap((m) => m.adminPages ?? []);
}

export function applyTransform<T>(name: string, value: T): T {
  let result = value;
  for (const mod of snapshot) {
    const transform = mod.transforms?.[name];
    if (typeof transform === 'function') {
      try {
        result = transform(result);
      } catch (err) {
        console.warn(`[OkiOk] transform "${name}" in "${mod.id}" failed`, err);
      }
    }
  }
  return result;
}

export function useModuleTransform<T>(name: string, value: T): T {
  const modules = useOkiOkModules();
  return useMemo(() => {
    let result = value;
    for (const mod of modules) {
      const transform = mod.transforms?.[name];
      if (typeof transform === 'function') {
        try {
          result = transform(result);
        } catch (err) {
          console.warn(`[OkiOk] transform "${name}" in "${mod.id}" failed`, err);
        }
      }
    }
    return result;
  }, [modules, name, value]);
}

export function getRoute() {
  // History API: путь и query берём из pathname/search; hash оставляем для совместимости.
  const raw = typeof window === 'undefined' ? '/' : `${window.location.pathname}${window.location.search}`;
  const [pathPart, queryPart] = raw.split('?');
  return {
    path: pathPart || '/',
    query: new URLSearchParams(queryPart ?? ''),
    hash: typeof window === 'undefined' ? '' : window.location.hash,
  };
}

export function onEvent(name: string, cb: (detail: unknown) => void): () => void {
  let set = eventListeners.get(name);
  if (!set) {
    set = new Set();
    eventListeners.set(name, set);
  }
  set.add(cb);
  return () => set?.delete(cb);
}

export function emitEvent(name: string, detail?: unknown): void {
  for (const cb of eventListeners.get(name) ?? []) {
    try {
      cb(detail);
    } catch (err) {
      console.warn(`[OkiOk] event "${name}" listener failed`, err);
    }
  }
  for (const mod of snapshot) {
    try {
      mod.onEvent?.(name, detail);
    } catch (err) {
      console.warn(`[OkiOk] module "${mod.id}" onEvent failed`, err);
    }
  }
}

export function registerModule(def: OkiOkModuleDefinition): void {
  if (!def || typeof def.id !== 'string' || !def.id.trim()) {
    console.warn('[OkiOk] registerModule: id required');
    return;
  }
  cleanups.get(def.id)?.();
  registry.set(def.id, def);
  publish();

  try {
    const cleanup = def.onReady?.({ route: getRoute() });
    if (typeof cleanup === 'function') cleanups.set(def.id, cleanup);
    def.onRoute?.({ route: getRoute() });
  } catch (err) {
    console.warn(`[OkiOk] module "${def.id}" boot failed`, err);
  }
}

export function unregisterModule(id: string): void {
  cleanups.get(id)?.();
  cleanups.delete(id);
  registry.delete(id);
  publish();
}

// ---------------------------------------------------------------------------
// React-слоты
// ---------------------------------------------------------------------------

interface ModuleSlotProps {
  name: string;
  props?: Record<string, unknown>;
  /** Контент ядра, который используется, если ни один модуль не занял слот. */
  fallback?: ReactNode;
}

/**
 * Точка расширения без лишнего DOM: если все модули сообщили setEmpty(true),
 * компонент возвращает null и секция исчезает из потока документа.
 */
export function ModuleSlot({ name, props = {}, fallback = null }: ModuleSlotProps) {
  const modules = useOkiOkModules();
  const [empty, setEmptyState] = useState<Record<string, boolean>>({});

  const setEmpty = useCallback((key: string, value: boolean) => {
    setEmptyState((prev) => (prev[key] === value ? prev : { ...prev, [key]: value }));
  }, []);

  const providers: Array<{ key: string; Component: OkiOkComponent }> = [];
  for (const mod of modules) {
    const raw = mod.slots?.[name];
    if (Array.isArray(raw)) {
      raw.forEach((Component, index) => {
        if (typeof Component === 'function') {
          providers.push({ key: `${mod.id}:${name}:${index}`, Component });
        }
      });
    } else if (typeof raw === 'function') {
      providers.push({ key: `${mod.id}:${name}`, Component: raw });
    }
  }

  if (!providers.length) return <>{fallback}</>;

  const visible = providers.filter((provider) => !empty[provider.key]);
  if (!visible.length) return null;

  return (
    <>
      {visible.map(({ key, Component }) => {
        const slot: SlotApi = {
          name,
          setEmpty: (value: boolean) => setEmpty(key, value),
        };
        // `fallback` передаётся провайдеру: пока модуль загружает данные,
        // он может показать исходный контент ядра без пустого экрана.
        return <Component key={key} {...props} fallback={fallback} slot={slot} />;
      })}
    </>
  );
}

// ---------------------------------------------------------------------------
// Загрузка активных модулей с сервера
// ---------------------------------------------------------------------------

const loadedFrontend = new Set<string>();
const loadingFrontend = new Set<string>();

function injectCss(moduleId: string, index: number, href: string, integrity?: string) {
  if (!isAllowedAssetUrl(href)) return;
  const attr = 'data-okiok-module-css';
  const key = `${moduleId}:${index}`;
  const existing = document.querySelector<HTMLLinkElement>(`link[${attr}="${key}"]`);
  if (existing) {
    // Новый архив может прийти с другой версией того же id — обновляем URL.
    if (existing.getAttribute('href') !== href) existing.setAttribute('href', href);
    if (integrity) existing.integrity = integrity;
    return;
  }
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  if (integrity) link.integrity = integrity;
  link.setAttribute(attr, key);
  document.head.appendChild(link);
}

/**
 * SRI-подобная проверка entry до динамического import: сверяем Content-Type
 * и (если манифест его даёт) SHA-256. Проверка имеет собственный таймаут.
 */
async function verifyModuleEntry(url: string, manifest: ActiveModuleManifest): Promise<void> {
  const response = await fetch(url, {
    credentials: 'include',
    cache: 'no-store',
    signal: moduleTimeoutSignal(),
  });
  if (!response.ok) throw new Error(`Модуль "${manifest.id}" вернул HTTP ${response.status}`);
  const contentType = response.headers.get('content-type') ?? '';
  if (!/javascript|ecmascript/i.test(contentType)) {
    throw new Error(`Модуль "${manifest.id}" не является JavaScript-файлом`);
  }
  const expected = (manifest.entry_sha256 ?? manifest.sha256 ?? '').toLowerCase();
  // crypto.subtle доступен только в secure context; на HTTP-стенде пропускаем
  // проверку хэша, но Content-Type и таймаут продолжают работать.
  if (!expected || !globalThis.crypto?.subtle) return;
  const digest = await globalThis.crypto.subtle.digest('SHA-256', await response.arrayBuffer());
  const actual = Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  if (actual !== expected) throw new Error(`SHA-256 модуля "${manifest.id}" не совпал`);
}

function removeModuleCss(moduleId: string) {
  document.querySelectorAll(`link[data-okiok-module-css^="${moduleId}:"]`).forEach((el) => el.remove());
}

/**
 * Загружает активные модули и синхронизирует frontend с сервером:
 * отключённые модули снимаются с регистрации, их CSS удаляется.
 */
export async function loadActiveModules(): Promise<void> {
  try {
    const data = await moduleApi.get<{ modules: ActiveModuleManifest[] }>('/modules/active');
    const active = data.modules ?? [];
    const activeIds = new Set(active.map((m) => m.id));

    for (const id of Array.from(loadedFrontend)) {
      if (activeIds.has(id)) continue;
      unregisterModule(id);
      loadedFrontend.delete(id);
      loadingFrontend.delete(id);
      removeModuleCss(id);
    }

    for (const manifest of active) {
      for (const [index, href] of (manifest.css ?? []).entries()) {
        injectCss(manifest.id, index, href, manifest.cssIntegrity?.[index]);
      }
      if (loadedFrontend.has(manifest.id) || loadingFrontend.has(manifest.id)) continue;
      if (!isAllowedAssetUrl(manifest.entry)) {
        console.warn(`[OkiOk] module "${manifest.id}" entry имеет неразрешённый origin — пропущен`);
        continue;
      }

      const version = encodeURIComponent(manifest.version || '1');
      const url = `${manifest.entry}${manifest.entry.includes('?') ? '&' : '?'}v=${version}`;
      loadingFrontend.add(manifest.id);
      try {
        await verifyModuleEntry(url, manifest);
        await import(/* @vite-ignore */ url);
        loadedFrontend.add(manifest.id);
      } catch (err) {
        loadedFrontend.delete(manifest.id);
        loadingFrontend.delete(manifest.id);
        removeModuleCss(manifest.id);
        console.warn(`[OkiOk] failed to load module "${manifest.id}"`, err);
      }
    }
  } catch (err) {
    console.warn('[OkiOk] active modules request failed', err);
  }
}

// ---------------------------------------------------------------------------
// window.OkiOk
// ---------------------------------------------------------------------------

const hooks = {
  useState: React.useState,
  useEffect: React.useEffect,
  useMemo: React.useMemo,
  useCallback: React.useCallback,
  useRef: React.useRef,
  useSyncExternalStore: React.useSyncExternalStore,
};

export interface OkiOkGlobal {
  version: string;
  React: typeof React;
  hooks: typeof hooks;
  h: typeof React.createElement;
  Fragment: typeof React.Fragment;
  api: typeof publicApi;
  ui: { toast: typeof toast };
  router: {
    useRouter: typeof useRouter;
    navigate: typeof navigate;
    matchRoute: typeof matchRoute;
  };
  auth: { useAuth: typeof useAuth };
  registerModule: typeof registerModule;
  unregisterModule: typeof unregisterModule;
  getModules: typeof getRegisteredModules;
  applyTransform: typeof applyTransform;
  events: { on: typeof onEvent; emit: typeof emitEvent };
  ModuleSlot: typeof ModuleSlot;
}

export const RUNTIME_VERSION = '1.0.0';

export function installOkiOkRuntime(): OkiOkGlobal {
  if (typeof window === 'undefined') {
    throw new Error('OkiOk runtime работает только в браузере');
  }
  const existing = window.OkiOk;
  if (existing?.version === RUNTIME_VERSION) return existing;

  const globalApi: OkiOkGlobal = {
    version: RUNTIME_VERSION,
    React,
    hooks,
    h: React.createElement,
    Fragment: React.Fragment,
    api: publicApi,
    ui: { toast },
    router: { useRouter, navigate, matchRoute },
    auth: { useAuth },
    registerModule,
    unregisterModule,
    getModules: getRegisteredModules,
    applyTransform,
    events: { on: onEvent, emit: emitEvent },
    ModuleSlot,
  };

  window.OkiOk = globalApi;
  booted = true;

  window.addEventListener('hashchange', () => {
    const ctx = { route: getRoute() };
    for (const mod of snapshot) {
      try {
        mod.onRoute?.(ctx);
      } catch (err) {
        console.warn(`[OkiOk] module "${mod.id}" onRoute failed`, err);
      }
    }
    emitEvent('route', ctx.route);
  });

  return globalApi;
}

export function isOkiOkBooted(): boolean {
  return booted;
}

declare global {
  interface Window {
    OkiOk?: OkiOkGlobal;
  }
}
