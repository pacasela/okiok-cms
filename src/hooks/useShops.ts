import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchShopsFeed } from '@/lib/api';
import type { ShopsFeedTab } from '@/lib/api';
import type { ShopFeedItem } from '@/lib/types';

/** Сколько шопсов тянем за один запрос. Сервер ограничивает 1..20. */
const PAGE_SIZE = 10;

/**
 * Город зрителя — выбранный на сайте (шапка/поиск). Сервер использует его
 * только для ранжирования «рядом со мной», не как жёсткий фильтр.
 */
function getViewerCity(): string {
  try {
    return localStorage.getItem('selected_city') || '';
  } catch {
    return '';
  }
}

export interface UseShopsResult {
  items: ShopFeedItem[];
  /** Заменить ленту целиком (оптимистичные патчи лайков/ответов). */
  updateItems: (items: ShopFeedItem[]) => void;
  tab: ShopsFeedTab;
  setTab: (tab: ShopsFeedTab) => void;
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  error: boolean;
  /** Догрузить следующую страницу (вызывается при подходе к концу ленты). */
  loadMore: () => Promise<void>;
  /** Догрузить страницы, пока нужный шопс не найдётся (deep-link). */
  ensureItem: (id: string) => Promise<boolean>;
  /** Открыть ленту с конкретного шопса (id) или с начала (null). */
  openId: string | null;
  open: (id?: string | null) => void;
  close: () => void;
  reload: () => void;
  /** Фильтры ленты: город и категория товара. */
  city: string;
  setCity: (city: string) => void;
  categoryId: string;
  setCategoryId: (id: string) => void;
  applyFilters: () => void;
  resetFilters: () => void;
}

/**
 * Лента шопсов: вкладки «Для вас» / «Подписки», фильтры по городу
 * и категории товара, постраничная догрузка.
 *
 * Состояние поднимается наверх, чтобы вход в ленту был из любого места:
 * главная, мобильная навигация, дашборд, карточка магазина.
 */
export function useShops(): UseShopsResult {
  const [items, setItems] = useState<ShopFeedItem[]>([]);
  const [tab, setTab] = useState<ShopsFeedTab>('foryou');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  // Фильтры: city/categoryId — то, что выбрал пользователь,
  // applied — то, что реально ушло в запрос.
  const [city, setCity] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [applied, setApplied] = useState<{ city: string; categoryId: string }>({
    city: '',
    categoryId: '',
  });

  // Копии состояния в ref: догрузка вызывается из обработчиков скролла,
  // где обычные замыкания успевают устареть.
  const itemsRef = useRef<ShopFeedItem[]>([]);
  const tabRef = useRef<ShopsFeedTab>('foryou');
  const appliedRef = useRef(applied);
  const offsetRef = useRef(0);
  const hasMoreRef = useRef(false);
  const loadingMoreRef = useRef(false);
  // Защита от гонки: быстрый переключатель вкладок/фильтров не должен
  // позволять запоздалому ответу перезаписать более свежую выдачу.
  const reqSeq = useRef(0);

  useEffect(() => {
    tabRef.current = tab;
  }, [tab]);
  useEffect(() => {
    appliedRef.current = applied;
  }, [applied]);

  const commitItems = useCallback((next: ShopFeedItem[]) => {
    itemsRef.current = next;
    setItems(next);
  }, []);

  const updateItems = useCallback(
    (next: ShopFeedItem[]) => {
      commitItems(next);
    },
    [commitItems]
  );

  const load = useCallback(
    async (t: ShopsFeedTab, f: { city: string; categoryId: string }) => {
      const seq = ++reqSeq.current;
      setLoading(true);
      setError(false);
      setLoadingMore(false);
      loadingMoreRef.current = false;
      try {
        const page = await fetchShopsFeed({
          tab: t,
          city: f.city,
          categoryId: f.categoryId,
          viewerCity: getViewerCity(),
          offset: 0,
          limit: PAGE_SIZE,
        });
        if (seq !== reqSeq.current) return;
        commitItems(page.items);
        offsetRef.current = page.items.length;
        hasMoreRef.current = page.hasMore;
        setHasMore(page.hasMore);
      } catch {
        if (seq !== reqSeq.current) return;
        commitItems([]);
        offsetRef.current = 0;
        hasMoreRef.current = false;
        setHasMore(false);
        setError(true);
      } finally {
        if (seq === reqSeq.current) setLoading(false);
      }
    },
    [commitItems]
  );

  useEffect(() => {
    load(tab, applied);
  }, [tab, applied, load]);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMoreRef.current) return;
    const seq = reqSeq.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const page = await fetchShopsFeed({
        tab: tabRef.current,
        city: appliedRef.current.city,
        categoryId: appliedRef.current.categoryId,
        viewerCity: getViewerCity(),
        offset: offsetRef.current,
        limit: PAGE_SIZE,
      });
      if (seq !== reqSeq.current) return;
      offsetRef.current += page.items.length;
      hasMoreRef.current = page.hasMore;
      setHasMore(page.hasMore);
      // Лента ранжируется по score, а просмотры влияют на score: между
      // страницами запись может «переехать». Дубли отсекаем по id.
      const seen = new Set(itemsRef.current.map((i) => i.id));
      const fresh = page.items.filter((i) => !seen.has(i.id));
      if (fresh.length) commitItems([...itemsRef.current, ...fresh]);
    } catch {
      /* догрузка не критична: пользователь может скроллить дальше */
    } finally {
      loadingMoreRef.current = false;
      if (seq === reqSeq.current) setLoadingMore(false);
    }
  }, [commitItems]);

  const ensureItem = useCallback(
    async (id: string): Promise<boolean> => {
      if (itemsRef.current.some((i) => i.id === id)) return true;
      // Максимум 5 страниц — защита от бесконечного цикла на битом id.
      for (let attempt = 0; attempt < 5; attempt += 1) {
        if (!hasMoreRef.current) break;
        const before = itemsRef.current.length;
        await loadMore();
        if (itemsRef.current.some((i) => i.id === id)) return true;
        // Страница не дала новых записей — дальше идти бессмысленно.
        if (itemsRef.current.length === before) break;
      }
      return itemsRef.current.some((i) => i.id === id);
    },
    [loadMore]
  );

  const reload = useCallback(() => {
    load(tab, applied);
  }, [tab, applied, load]);

  const applyFilters = useCallback(() => {
    setApplied({ city, categoryId });
  }, [city, categoryId]);

  const resetFilters = useCallback(() => {
    setCity('');
    setCategoryId('');
    setApplied({ city: '', categoryId: '' });
  }, []);

  return {
    items,
    updateItems,
    tab,
    setTab,
    loading,
    loadingMore,
    hasMore,
    error,
    loadMore,
    ensureItem,
    openId,
    open: (id: string | null = null) => setOpenId(id),
    close: () => setOpenId(null),
    reload,
    city,
    setCity,
    categoryId,
    setCategoryId,
    applyFilters,
    resetFilters,
  };
}
