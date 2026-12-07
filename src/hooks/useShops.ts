import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchShopsFeed } from '@/lib/api';
import type { ShopsFeedTab } from '@/lib/api';
import type { ShopFeedItem } from '@/lib/types';

export interface UseShopsResult {
  items: ShopFeedItem[];
  setItems: React.Dispatch<React.SetStateAction<ShopFeedItem[]>>;
  tab: ShopsFeedTab;
  setTab: (tab: ShopsFeedTab) => void;
  loading: boolean;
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
 * и категории товара, полноэкранный просмотр.
 *
 * Состояние поднимается наверх, чтобы вход в ленту был из любого места:
 * главная, мобильная навигация, дашборд, карточка магазина.
 */
export function useShops(): UseShopsResult {
  const [items, setItems] = useState<ShopFeedItem[]>([]);
  const [tab, setTab] = useState<ShopsFeedTab>('foryou');
  const [loading, setLoading] = useState(true);
  const [openId, setOpenId] = useState<string | null>(null);

  // Фильтры: city/categoryId — то, что выбрал пользователь,
  // appliedCity/appliedCategoryId — то, что реально ушло в запрос.
  const [city, setCity] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [applied, setApplied] = useState<{ city: string; categoryId: string }>({
    city: '',
    categoryId: '',
  });

  // Защита от гонки: быстрый переключатель вкладок/фильтров не должен
  // позволять запоздалому ответу перезаписать более свежую выдачу.
  const reqSeq = useRef(0);
  const load = useCallback(async (t: ShopsFeedTab, f: { city: string; categoryId: string }) => {
    const seq = ++reqSeq.current;
    setLoading(true);
    try {
      const data = await fetchShopsFeed({ tab: t, city: f.city, categoryId: f.categoryId });
      if (seq === reqSeq.current) setItems(data);
    } catch {
      if (seq === reqSeq.current) setItems([]);
    } finally {
      if (seq === reqSeq.current) setLoading(false);
    }
  }, []);

  useEffect(() => { load(tab, applied); }, [tab, applied, load]);

  const reload = useCallback(() => { load(tab, applied); }, [tab, applied, load]);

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
    setItems,
    tab,
    setTab,
    loading,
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
