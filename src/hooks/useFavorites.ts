import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchFavorites, addFavorite, removeFavorite } from '@/lib/api';
import type { Listing } from '@/lib/types';

/**
 * Shared-стор избранного (модульный синглтон).
 *
 * Все карточки объявлений используют один и тот же набор избранного: данные
 * загружаются один раз (первый вызов useFavorites), а каждый компонент
 * подписывается на изменения. Благодаря этому в ленте из 20 карточек не
 * будет 20 одинаковых запросов к /favorites.
 */
let cache: Listing[] = [];
let cacheLoaded = false;
let loadingPromise: Promise<void> | null = null;
/** Увеличивается при каждой смене пользователя/сбросе — старые ответы игнорируем. */
let loadGeneration = 0;
let currentUserId: string | null = null;
const listeners = new Set<() => void>();
const userListeners = new Set<(userId: string | null) => void>();

function emit(): void {
  for (const fn of listeners) fn();
}

function setCache(next: Listing[]): void {
  cache = next;
  cacheLoaded = true;
  emit();
}

function canApply(generation: number, userId: string | null): boolean {
  return generation === loadGeneration && userId === currentUserId;
}

function ensureLoaded(): void {
  if (cacheLoaded || loadingPromise) return;
  const generation = loadGeneration;
  const userId = currentUserId;
  loadingPromise = fetchFavorites()
    .then((favs) => {
      if (canApply(generation, userId)) setCache(favs);
    })
    .catch(() => {
      if (canApply(generation, userId)) setCache([]);
    })
    .finally(() => {
      if (generation === loadGeneration) loadingPromise = null;
    });
}

function invalidateCache(): void {
  loadGeneration += 1;
  cache = [];
  cacheLoaded = false;
  loadingPromise = null;
  emit();
}

/** Текущий пользователь стора (для начального состояния хука). */
export function getFavoritesUser(): string | null {
  return currentUserId;
}

/** Подписка на смену пользователя — без циклического импорта auth.tsx. */
export function subscribeFavoritesUser(listener: (userId: string | null) => void): () => void {
  userListeners.add(listener);
  return () => {
    userListeners.delete(listener);
  };
}

/** Вызывать при логине/логауте: кэш другого пользователя больше не валиден. */
export function setFavoritesUser(userId: string | null): void {
  if (userId === currentUserId) return;
  currentUserId = userId;
  invalidateCache();
  for (const listener of userListeners) listener(userId);
  // После входа подгружаем избранное сразу, без F5.
  if (userId) ensureLoaded();
}

/**
 * Сбросить кэш (вызывать при logout / смене пользователя) — иначе избранное
 * предыдущего пользователя останется видимым следующему.
 * Если пользователь авторизован — сразу инициируем перезагрузку.
 */
export function resetFavoritesCache(): void {
  invalidateCache();
  if (currentUserId) ensureLoaded();
}

function updateFavorites(mutator: (prev: Listing[]) => Listing[]): void {
  const next = mutator(cache);
  setCache(next);
}

async function syncFromServer(): Promise<void> {
  const generation = loadGeneration;
  const userId = currentUserId;
  try {
    const favs = await fetchFavorites();
    if (canApply(generation, userId)) setCache(favs);
  } catch {
    // Оставляем текущий кэш.
  }
}

export interface UseFavoritesResult {
  favorites: Listing[];
  loading: boolean;
  /** Проверить, находится ли объявление в избранном (по id). */
  isFavorite: (listingId: string) => boolean;
  /** Переключить состояние избранного; возвращает новое состояние. */
  toggle: (listingId: string) => Promise<boolean>;
  refresh: () => void;
}

/**
 * useFavorites — доступ к единому стору избранного.
 *
 * Вызывать можно из любой карточки: первый вызов инициирует загрузку,
 * остальные просто подписываются на тот же стор.
 */
export function useFavorites(): UseFavoritesResult {
  const [, setTick] = useState(0);
  const mountedRef = useRef(false);
  const [userId, setUserId] = useState(getFavoritesUser());

  useEffect(() => subscribeFavoritesUser(setUserId), []);

  useEffect(() => {
    // mountedRef и стор пересбрасываются при смене user.id: раньше первая
    // загрузка после логина блокировалась старым mountedRef до F5.
    mountedRef.current = true;
    ensureLoaded();
  }, [userId]);

  useEffect(() => {
    const listener = () => setTick((t) => t + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  const isFavorite = useCallback((listingId: string) => cache.some((l) => l.id === listingId), []);

  const toggle = useCallback(async (listingId: string): Promise<boolean> => {
    const currently = cache.some((l) => l.id === listingId);
    // Оптимистичное обновление.
    updateFavorites((prev) =>
      currently ? prev.filter((l) => l.id !== listingId) : [{ id: listingId } as Listing, ...prev]
    );
    try {
      if (currently) await removeFavorite(listingId);
      else await addFavorite(listingId);
      await syncFromServer();
      return !currently;
    } catch {
      await syncFromServer();
      return currently;
    }
  }, []);

  const refresh = useCallback(() => {
    cacheLoaded = false;
    loadingPromise = null;
    ensureLoaded();
  }, []);

  return { favorites: cache, loading: !cacheLoaded, isFavorite, toggle, refresh };
}
