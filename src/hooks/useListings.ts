import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchListings, type FetchListingsOptions } from '@/lib/api';
import type { Listing } from '@/lib/types';

export interface UseListingsResult {
  listings: Listing[];
  total: number;
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  error: string | null;
  /** Повторить загрузку первой страницы. */
  refresh: () => void;
  /** Подгрузить следующую страницу (инфинит-скролл). */
  loadMore: () => void;
}

/**
 * useListings — загрузка объявлений с пагинацией и инфинит-скроллом.
 *
 * Каждый запрос имеет свой AbortController: при смене фильтров/сортировки или
 * размонтировании старый ответ не может перезаписать новый результат (гонка
 * ответов). Отменённые запросы не выставляют ошибку.
 */
export function useListings(options: FetchListingsOptions = {}): UseListingsResult {
  const [listings, setListings] = useState<Listing[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Стабилизируем опции: сравниваем по JSON, чтобы не перезагружать лишний раз.
  const optsKey = JSON.stringify(options);
  const optsRef = useRef(options);
  optsRef.current = options;
  const requestRef = useRef<AbortController | null>(null);

  const limit = options.limit ?? 20;

  const loadFirst = useCallback(() => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true);
    setHasMore(false);
    setError(null);
    fetchListings({ ...optsRef.current, page: 1, signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return;
        setListings(res.listings);
        setTotal(res.total);
        setHasMore(limit < res.total);
        setPage(1);
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setError(e instanceof Error ? e.message : 'Не удалось загрузить объявления');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [optsKey, limit]);

  const loadMore = useCallback(() => {
    if (loading || loadingMore || !hasMore) return;
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoadingMore(true);
    fetchListings({ ...optsRef.current, page: page + 1, signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return;
        setListings((prev) => {
          const seen = new Set(prev.map((l) => l.id));
          const fresh = res.listings.filter((l) => !seen.has(l.id));
          return [...prev, ...fresh];
        });
        setPage((p) => p + 1);
        setTotal(res.total);
        setHasMore((page + 1) * limit < res.total);
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setError(e instanceof Error ? e.message : 'Не удалось загрузить объявления');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingMore(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, loadingMore, hasMore, page, optsKey, limit]);

  useEffect(() => {
    loadFirst();
  }, [loadFirst]);

  useEffect(() => () => {
    requestRef.current?.abort();
  }, []);

  return { listings, total, loading, loadingMore, hasMore, error, refresh: loadFirst, loadMore };
}
