import { useEffect, useState, useMemo } from 'react';
import { AppLayout } from '@/components/AppLayout';
import { CompanyCard, CompanyCardSkeleton } from '@/components/CompanyCard';
import { ShopStoreCard } from '@/components/ShopStoreCard';
import { isCompanyVerified } from '@/lib/verification';
import { useSEO } from '@/lib/seo';
import { fetchFeaturedCompanies, fetchNewCompanies } from '@/lib/api';
import { navigate } from '@/lib/router';
import { cn } from '@/lib/utils';
import type { Company, Category, SiteSettings } from '@/lib/types';
import {
  Store, Search, Package, X, SlidersHorizontal,
} from 'lucide-react';

interface StoresPageProps {
  settings: SiteSettings | null;
  categories: Category[];
  onSearch: (query: string, city: string) => void;
}

type FilterKey = 'all' | 'top' | 'new' | 'verified' | 'withProducts';
type SortKey = 'rating' | 'created' | 'products' | 'subscribers';

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: 'Все' },
  { key: 'top', label: 'Лучшие' },
  { key: 'new', label: 'Новые' },
  { key: 'verified', label: 'Проверенные' },
  { key: 'withProducts', label: 'С товарами' },
];

const SORTS: { key: SortKey; label: string }[] = [
  { key: 'rating', label: 'По рейтингу' },
  { key: 'created', label: 'Сначала новые' },
  { key: 'products', label: 'По количеству товаров' },
  { key: 'subscribers', label: 'По подписчикам' },
];

/**
 * Каталог магазинов: поиск, фильтры и сортировка; лучшие витрины
 * показываются крупными карточками-шапками, остальные — сеткой.
 */
export function StoresPage({ settings, categories, onSearch }: StoresPageProps) {
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [sort, setSort] = useState<SortKey>('rating');

  useSEO({ title: `Магазины — ${settings?.site_name ?? 'Объявления'}` });

  useEffect(() => {
    Promise.all([
      fetchFeaturedCompanies(50),
      fetchNewCompanies(50),
    ])
      .then(([featured, fresh]) => {
        const seen = new Set<string>();
        const merged: Company[] = [];
        for (const c of [...featured, ...fresh]) {
          if (!seen.has(c.id)) { seen.add(c.id); merged.push(c); }
        }
        setCompanies(merged);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const filtered = useMemo(() => {
    let list = [...companies];
    if (query.trim()) {
      const q = query.toLowerCase();
      list = list.filter(
        (c) =>
          (c.name ?? '').toLowerCase().includes(q) ||
          (c.description ?? '').toLowerCase().includes(q),
      );
    }
    switch (filter) {
      case 'top':
        list.sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0));
        break;
      case 'new':
        list.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
        break;
      case 'verified':
        list = list.filter(isCompanyVerified);
        break;
      case 'withProducts':
        list = list.filter((c) => (c.listing_count ?? 0) > 0);
        break;
    }
    // Сортировка по выбранному полю применяется после фильтра-режима,
    // чтобы «Лучшие» и «Новые» оставались осмысленными быстрыми пресетами.
    if (filter === 'all') {
      switch (sort) {
        case 'created':
          list.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
          break;
        case 'products':
          list.sort((a, b) => (b.listing_count ?? 0) - (a.listing_count ?? 0));
          break;
        case 'subscribers':
          list.sort((a, b) => (b.subscriber_count ?? 0) - (a.subscriber_count ?? 0));
          break;
        default:
          list.sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0));
      }
    }
    return list;
  }, [companies, filter, query, sort]);

  const totalCount = companies.length;
  const verifiedCount = companies.filter(isCompanyVerified).length;
  const totalListings = companies.reduce((s, c) => s + (c.listing_count ?? 0), 0);
  const hasFilters = !!query || filter !== 'all';
  // Крупные витрины — только на «главной» каталога, без активных фильтров.
  const showcase = !hasFilters && filtered.length > 0
    ? [...filtered]
        .sort((a, b) => {
          const weight = (c: Company) =>
            (c.is_vip_magazine ? 4 : 0) + (c.is_recommended ? 3 : 0) +
            (c.is_promoted ? 2 : 0) + (isCompanyVerified(c) ? 1 : 0);
          return weight(b) - weight(a) || (Number(b.rating) || 0) - (Number(a.rating) || 0);
        })
        .slice(0, 2)
    : [];

  return (
    <AppLayout settings={settings} categories={categories} onSearch={onSearch}>
      <div className="ok-page-head">
        <div>
          <p className="ok-eyebrow">Компании и продавцы</p>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Store size={28} /> Магазины
          </h1>
          <p>
            {loading
              ? 'Загрузка…'
              : `${totalCount} магазинов · ${verifiedCount} проверено · ${totalListings} объявлений`}
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => navigate('/dashboard/company')}>
          <Store size={18} /> Открыть магазин
        </button>
      </div>

      {!loading && totalCount > 0 && (
        <div className="ok-company-stats" style={{ marginBottom: 16 }}>
          <div className="ok-company-stat">
            <strong>{totalCount}</strong>
            <span>магазинов</span>
          </div>
          <div className="ok-company-stat">
            <strong>{verifiedCount}</strong>
            <span>проверено</span>
          </div>
          <div className="ok-company-stat">
            <strong>{totalListings}</strong>
            <span>объявлений</span>
          </div>
        </div>
      )}

      {showcase.length > 0 && (
        <section className="ok-stores-showcase">
          <div className="ok-section-heading">
            <h2>Витрина магазинов</h2>
            <span className="ok-muted" style={{ fontSize: 12 }}>Рекомендуем посмотреть</span>
          </div>
          <div className={cn('ok-shop-showcase-strip', showcase.length === 1 ? 'ok-shop-showcase-strip--single' : 'ok-shop-showcase-strip--pair')}>
            {showcase.map((c) => <ShopStoreCard key={c.id} company={c} layout={showcase.length === 1 ? 'single' : 'pair'} />)}
          </div>
        </section>
      )}

      <div className="ok-stores-toolbar">
        <div className="ok-search-field">
          <Search aria-hidden="true" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск магазинов…"
            aria-label="Поиск магазинов"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} aria-label="Очистить" className="ok-icon-btn">
              <X />
            </button>
          )}
        </div>
        <label className="ok-stores-sort">
          <SlidersHorizontal size={16} aria-hidden="true" />
          <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}
            aria-label="Сортировка магазинов">
            {SORTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </label>
      </div>

      <div className="ok-active-filters" style={{ marginBottom: 20 }}>
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilter(f.key)}
            className={cn('ok-chip', filter === f.key && 'selected')}
            aria-pressed={filter === f.key}
          >
            {f.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="ok-store-grid">
          {Array.from({ length: 6 }).map((_, i) => (
            <CompanyCardSkeleton key={i} />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="ok-empty-state">
          <Store size={42} />
          <h3>{hasFilters ? 'Ничего не найдено' : 'Магазинов пока нет'}</h3>
          <p>
            {hasFilters
              ? 'Попробуйте изменить фильтры или поисковый запрос.'
              : 'Будьте первым — создайте магазин.'}
          </p>
          {!hasFilters && (
            <button type="button" className="btn btn-primary" onClick={() => navigate('/dashboard/company')}>
              Создать магазин
            </button>
          )}
        </div>
      ) : (
        <div className="ok-store-grid">
          {filtered.map((c) => (
            <CompanyCard key={c.id} company={c} />
          ))}
        </div>
      )}

      {!loading && totalCount > 0 && (
        <div className="ok-form-actions" style={{ justifyContent: 'center', marginTop: 26 }}>
          <button type="button" className="btn btn-outline" onClick={() => navigate('/dashboard/company')}>
            <Package size={17} /> Открыть свой магазин
          </button>
        </div>
      )}
    </AppLayout>
  );
}
