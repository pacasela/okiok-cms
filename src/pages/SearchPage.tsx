import { useCallback, useEffect, useState, useMemo } from 'react';
import { SlidersHorizontal, X, Bell } from 'lucide-react';
import { AppLayout } from '@/components/AppLayout';
import { ListingGrid } from '@/components/ListingGrid';
import { FiltersDialog, EMPTY_FILTERS, type SearchFilters } from '@/components/FiltersDialog';
import { SavedSearchesDialog } from '@/components/SavedSearchesDialog';
import type { FilterValues } from '@/components/CategoryFilterFields';
import { useSEO } from '@/lib/seo';
import { navigate } from '@/lib/router';
import { useAuth } from '@/lib/auth';
import { useListings } from '@/hooks/useListings';
import { fetchAllCompaniesForFilter } from '@/lib/api';
import { fetchCategoryAttributes, fetchDictItemsByIds } from '@/features/classification/api';
import { AttributeFields } from '@/features/classification/AttributeFields';
import {
  fromUrlFilters,
  isEmptyValue,
  toApiFilters,
  toUrlFilters,
  withDependentReset,
} from '@/features/classification/serialize';
import type { AttributeDefinition, FieldValue } from '@/features/classification/types';
import type { Category, Company, SiteSettings, Listing } from '@/lib/types';
import { cn, formatPrice } from '@/lib/utils';
import { categoryIcon } from '@/lib/categoryIcons';
import { ModuleSlot } from '@/lib/okiokModules';

interface SearchPageProps {
  settings: SiteSettings | null;
  categories: Category[];
  categorySlug?: string;
  searchQuery?: string;
  city?: string;
  sort?: string;
  featuredOnly?: boolean;
  companyOnly?: boolean;
}

const PER_PAGE = 20;

function currentHashQuery(): URLSearchParams {
  // History API: параметры живут в location.search. Старые hash-ссылки (#/search?...)
  // продолжают работать до момента их нормализации роутером.
  const hash = window.location.hash.startsWith('#/') ? window.location.hash.slice(1) : '';
  const raw = hash || `${window.location.pathname}${window.location.search}`;
  return new URLSearchParams(raw.split('?')[1] ?? '');
}

function boolParam(sp: URLSearchParams, key: string, fallback = false): boolean {
  if (!sp.has(key)) return fallback;
  const raw = sp.get(key);
  return raw === '1' || raw === 'true';
}

function filtersFromUrl(sp: URLSearchParams, city: string, companyOnly: boolean): SearchFilters {
  return {
    priceMin: sp.get('price_min') ?? sp.get('min') ?? '',
    priceMax: sp.get('price_max') ?? sp.get('max') ?? '',
    condition: sp.get('condition') ?? '',
    city: sp.get('city') ?? city,
    companyId: sp.get('company') ?? sp.get('company_id') ?? '',
    companyOnly: boolParam(sp, 'company_only', companyOnly),
    sellerType: sp.get('seller') === 'private' || sp.get('seller') === 'company'
      ? (sp.get('seller') as 'private' | 'company')
      : '',
    verifiedOnly: boolParam(sp, 'verified', false),
    // Единый формат filters[key] / filters[key_min] / filters[key_max].
    cat: fromUrlFilters(sp),
  };
}

interface UrlState {
  slug?: string;
  query?: string;
  city: string;
  sort: string;
  filters: SearchFilters;
  sortBy?: string;
  sortDir: 'asc' | 'desc';
}

function buildUrl({ slug, query, city, sort, filters, sortBy, sortDir }: UrlState): string {
  const base = slug ? `/category/${slug}` : '/search';
  const params = new URLSearchParams();
  if (query) params.set('q', query);
  if (city) params.set('city', city);
  if (sort && sort !== 'new') params.set('sort', sort);
  if (filters.priceMin) params.set('price_min', filters.priceMin);
  if (filters.priceMax) params.set('price_max', filters.priceMax);
  if (filters.condition) params.set('condition', filters.condition);
  if (filters.companyId) params.set('company', filters.companyId);
  if (filters.companyOnly) params.set('company_only', '1');
  if (filters.sellerType) params.set('seller', filters.sellerType);
  if (filters.verifiedOnly) params.set('verified', '1');
  if (sortBy) {
    params.set('sortBy', sortBy);
    params.set('sortDir', sortDir);
  }
  toUrlFilters(filters.cat, params);
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function formatCatValue(
  def: AttributeDefinition | undefined,
  raw: FieldValue | undefined,
  dictLabels: Record<string, string>
): string {
  if (raw === undefined || raw === null) return '';
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const range = raw as { min?: string; max?: string };
    return [range.min ? `от ${range.min}` : '', range.max ? `до ${range.max}` : '']
      .filter(Boolean)
      .join(' ') + (def?.unit ? ` ${def.unit}` : '');
  }
  const values = Array.isArray(raw) ? raw.map(String) : [String(raw)];
  const labels = values.map((value) => {
    if (value === 'true') return 'Да';
    if (value === 'false') return 'Нет';
    if (def?.type === 'dictionary' || def?.dict) {
      return dictLabels[value] ?? (isUuid(value) ? 'Значение справочника' : value);
    }
    if (def?.type === 'select' || def?.type === 'multiselect') {
      return def.options?.find((o) => String(o.value) === value)?.label ?? value;
    }
    return value;
  });
  return labels.join(', ') + (def?.unit ? ` ${def.unit}` : '');
}

/**
 * SearchPage — выдача в оформлении шаблона: заголовок результатов,
 * счётчик, активные фильтры-чипы, кнопка «Фильтры» (диалог шаблона),
 * сортировка и сетка карточек.
 *
 * Все параметры категории читаются из единого реестра характеристик,
 * сохраняются в URL и проходят через общую сериализацию классификации.
 */
export function SearchPage({
  settings,
  categories,
  categorySlug,
  searchQuery,
  city,
  sort,
  featuredOnly,
  companyOnly,
}: SearchPageProps) {
  const initialQuery = currentHashQuery();
  const { user } = useAuth();
  const [hashQuery, setHashQuery] = useState(() => initialQuery.toString());
  const [savedOpen, setSavedOpen] = useState(false);
  const [filters, setFilters] = useState<SearchFilters>(() =>
    filtersFromUrl(initialQuery, city ?? '', companyOnly ?? false),
  );
  const [draft, setDraft] = useState<SearchFilters>(() =>
    filtersFromUrl(initialQuery, city ?? '', companyOnly ?? false),
  );
  const [draftCategory, setDraftCategory] = useState(categorySlug ?? '');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [allCompanies, setAllCompanies] = useState<Company[]>([]);
  const [catDefs, setCatDefs] = useState<AttributeDefinition[]>([]);
  const [dictLabels, setDictLabels] = useState<Record<string, string>>({});
  const [sortBy, setSortBy] = useState(() => initialQuery.get('sortBy') ?? '');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(() =>
    initialQuery.get('sortDir') === 'asc' ? 'asc' : 'desc',
  );

  const currentCategory = categorySlug ? categories.find((c) => c.slug === categorySlug) : null;
  // Навигация показывается внутри ТЕКУЩЕЙ категории: на третьем уровне
  // это марки («Toyota», «Kia»), а не соседние разделы второго уровня.
  const groupCategory = currentCategory ?? null;
  const parentCategory = currentCategory?.parent_id
    ? categories.find((c) => c.id === currentCategory.parent_id) ?? null
    : null;

  useSEO({
    title: currentCategory
      ? `${currentCategory.name} — купить, продать | ${settings?.site_name ?? 'Объявления'}`
      : searchQuery
        ? `Поиск: ${searchQuery} — ${settings?.site_name ?? 'Объявления'}`
        : `Все объявления — ${settings?.site_name ?? 'Объявления'}`,
    description: currentCategory
      ? `${currentCategory.name} — объявления о покупке и продаже. Огромный выбор, лучшие цены.`
      : 'Поиск по всем объявлениям. Фильтры по цене, городу, состоянию.',
  });

  useEffect(() => {
    fetchAllCompaniesForFilter().then(setAllCompanies).catch(() => {});
  }, []);

  // Hash-роутер: фильтры живут в query-части hash. Слушаем её напрямую,
  // чтобы «назад/вперёд» и ссылки из шапки всегда восстанавливали состояние.
  useEffect(() => {
    const handler = () => setHashQuery(currentHashQuery().toString());
    window.addEventListener('hashchange', handler);
    return () => window.removeEventListener('hashchange', handler);
  }, []);

  useEffect(() => {
    const sp = new URLSearchParams(hashQuery);
    const next = filtersFromUrl(sp, city ?? '', companyOnly ?? false);
    setFilters(next);
    setDraft(next);
    setDraftCategory(categorySlug ?? '');
    setSortBy(sp.get('sortBy') ?? '');
    setSortDir(sp.get('sortDir') === 'asc' ? 'asc' : 'desc');
  }, [hashQuery, categorySlug, searchQuery, city, companyOnly]);

  // Открытие фильтров по ссылке из шапки/главной: /search?filters=1
  useEffect(() => {
    if (currentHashQuery().get('filters') === '1') {
      setDraft(filters);
      setDraftCategory(categorySlug ?? '');
      setFiltersOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Единый реестр полей для фильтров: те же определения, что использует мастер.
  useEffect(() => {
    const cat = categories.find((c) => c.slug === draftCategory || c.id === draftCategory);
    if (!cat) {
      setCatDefs([]);
      return;
    }
    let cancelled = false;
    fetchCategoryAttributes(cat.id)
      .then((defs) => {
        if (!cancelled) setCatDefs(defs);
      })
      .catch(() => {
        if (!cancelled) setCatDefs([]);
      });
    return () => { cancelled = true; };
  }, [draftCategory, categories]);

  const dictValueIds = useMemo(() => {
    const ids: string[] = [];
    for (const def of catDefs) {
      if (def.type !== 'dictionary' && !def.dict) continue;
      const raw = filters.cat[def.key];
      if (raw === undefined || raw === null) continue;
      if (Array.isArray(raw)) ids.push(...raw.map(String));
      else if (typeof raw === 'string') ids.push(raw);
    }
    return [...new Set(ids)].filter((id) => isUuid(id) && !dictLabels[id]).slice(0, 100);
  }, [catDefs, filters.cat, dictLabels]);

  useEffect(() => {
    if (!dictValueIds.length) return;
    let cancelled = false;
    fetchDictItemsByIds(dictValueIds)
      .then((items) => {
        if (cancelled) return;
        setDictLabels((prev) => {
          const next = { ...prev };
          for (const item of items) next[item.id] = item.name;
          return next;
        });
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [dictValueIds]);

  const options = useMemo(
    () => ({
      categorySlug,
      city: filters.city || undefined,
      search: searchQuery,
      priceMin: filters.priceMin ? Number(filters.priceMin) : undefined,
      priceMax: filters.priceMax ? Number(filters.priceMax) : undefined,
      condition: filters.condition || undefined,
      companyId: filters.companyId || undefined,
      companyOnly: filters.companyOnly || undefined,
      sellerType: filters.sellerType || undefined,
      verifiedOnly: filters.verifiedOnly || undefined,
      // featured фильтруется сервером: иначе в выдачу попадают только первые
      // 20 объявлений с is_featured, а счётчик/пагинация врут.
      featured: featuredOnly || undefined,
      categoryFilters: toApiFilters(filters.cat, catDefs),
      limit: PER_PAGE,
      ...(sortBy
        ? { sortBy, sortDir }
        : {
            orderBy:
              sort === 'popular' ? 'views_count' : sort === 'price_asc' || sort === 'price_desc' ? 'price' : 'created_at',
            ascending: sort === 'price_asc',
          }),
    }),
    [categorySlug, searchQuery, filters, sort, sortBy, sortDir, catDefs, featuredOnly]
  );

  const { listings, total, loading, loadingMore, hasMore, loadMore } = useListings(options);

  // Основной путь — серверный параметр featured=true (корректные total и
  // пагинация). Клиентская проверка остаётся только как защита от старого
  // бэкенда, который ещё не понимает этот параметр.
  const visibleListings: Listing[] = featuredOnly
    ? listings.filter((listing) => listing.is_featured)
    : listings;
  const visibleTotal = featuredOnly && visibleListings.length < listings.length
    ? visibleListings.length
    : total;

  const updateFilters = useCallback((next: SearchFilters) => {
    setFilters(next);
    setDraft(next);
    navigate(buildUrl({
      slug: categorySlug,
      query: searchQuery,
      city: next.city,
      sort: sort ?? 'new',
      filters: next,
      sortBy,
      sortDir,
    }));
  }, [categorySlug, searchQuery, sort, sortBy, sortDir]);

  function openFilters() {
    setDraft(filters);
    setDraftCategory(categorySlug ?? '');
    setFiltersOpen(true);
  }

  function patchDraft(patch: Partial<SearchFilters>) {
    setDraft((d) => ({ ...d, ...patch }));
  }

  function applyFilters() {
    const nextSlug = draftCategory || undefined;
    setFilters(draft);
    setFiltersOpen(false);
    navigate(buildUrl({
      slug: nextSlug,
      query: searchQuery,
      city: draft.city,
      sort: sort ?? 'new',
      filters: draft,
      sortBy,
      sortDir,
    }));
  }

  function resetFilters() {
    const next = { ...EMPTY_FILTERS, city: city ?? '' };
    updateFilters(next);
  }

  function resetAll() {
    setFilters(EMPTY_FILTERS);
    setDraft(EMPTY_FILTERS);
    setDraftCategory('');
    setSortBy('');
    setSortDir('desc');
    navigate('/search');
  }

  function changeAttributeSort(value: string) {
    if (!value) {
      setSortBy('');
      setSortDir('desc');
    } else {
      const [key, dir] = value.split(':');
      setSortBy(key);
      setSortDir(dir === 'asc' ? 'asc' : 'desc');
    }
    navigate(buildUrl({
      slug: categorySlug,
      query: searchQuery,
      city: filters.city,
      sort: sort ?? 'new',
      filters,
      sortBy: value ? value.split(':')[0] : '',
      sortDir: value?.endsWith(':asc') ? 'asc' : 'desc',
    }));
  }

  const hasFilters =
    filters.priceMin ||
    filters.priceMax ||
    filters.condition ||
    filters.city ||
    filters.companyId ||
    filters.companyOnly ||
    filters.sellerType ||
    filters.verifiedOnly ||
    Object.keys(filters.cat ?? {}).length > 0;

  const activeCatItems = useMemo(() => {
    const byKey = new Map(catDefs.map((d) => [d.key, d]));
    return Object.entries(filters.cat ?? {})
      .filter(([, value]) => !isEmptyValue(value))
      .map(([key, value]) => ({
        key,
        label: byKey.get(key)?.label ?? 'Параметр',
        text: formatCatValue(byKey.get(key), value, dictLabels),
      }));
  }, [catDefs, filters.cat, dictLabels]);

  const sortableDefs = catDefs.filter((d) => d.is_sortable);

  // Критерии для подписки на поиск: только то, что умеет проверять сервер
  // (запрос, категория с подкатегориями, город, диапазон цены).
  const savedParams = useMemo(() => {
    const p: { q?: string; categoryId?: string; city?: string; priceMin?: number; priceMax?: number } = {};
    if (searchQuery?.trim()) p.q = searchQuery.trim();
    if (currentCategory?.id) p.categoryId = currentCategory.id;
    if (filters.city) p.city = filters.city;
    const min = Number(filters.priceMin);
    const max = Number(filters.priceMax);
    if (filters.priceMin && Number.isFinite(min)) p.priceMin = min;
    if (filters.priceMax && Number.isFinite(max)) p.priceMax = max;
    return p;
  }, [searchQuery, currentCategory, filters.city, filters.priceMin, filters.priceMax]);

  const savedTitle = [
    currentCategory?.name ?? 'Все объявления',
    filters.city,
    searchQuery?.trim() ? `«${searchQuery.trim()}»` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const title = currentCategory
    ? currentCategory.name
    : searchQuery
      ? `Результаты: «${searchQuery}»`
      : 'Все объявления';

  return (
    <AppLayout
      settings={settings}
      categories={categories}
      onSearch={(q, c) =>
        navigate(`/search?q=${encodeURIComponent(q)}${c ? `&city=${encodeURIComponent(c)}` : ''}`)
      }
      initialQuery={searchQuery}
      initialCity={city}
    >
      <section className="ok-results-toolbar" aria-labelledby="results-title">
        <div>
          <p className="ok-eyebrow">{currentCategory ? 'Раздел каталога' : 'Объявления'}</p>
          <h1 id="results-title">{title}</h1>
          <p className="ok-muted" aria-live="polite">
            {loading
              ? 'Загрузка…'
              : `${visibleTotal} ${pluralize(visibleTotal, 'объявление', 'объявления', 'объявлений')}`}
          </p>
        </div>
        <button type="button" className="btn btn-tonal" onClick={resetAll}>
          <X size={18} />
          Сбросить
        </button>
      </section>

      <ModuleSlot
        name={currentCategory ? 'category_page' : 'search_results'}
        fallback={null}
      />

      <div className="ok-active-filters">
        {filters.city && (
          <FilterChip label={filters.city} onRemove={() => updateFilters({ ...filters, city: '' })} />
        )}
        {filters.priceMin && (
          <FilterChip
            label={`от ${formatPrice(Number(filters.priceMin))}`}
            onRemove={() => updateFilters({ ...filters, priceMin: '' })}
          />
        )}
        {filters.priceMax && (
          <FilterChip
            label={`до ${formatPrice(Number(filters.priceMax))}`}
            onRemove={() => updateFilters({ ...filters, priceMax: '' })}
          />
        )}
        {filters.condition && (
          <FilterChip
            label={filters.condition === 'new' ? 'Новое' : 'Б/у'}
            onRemove={() => updateFilters({ ...filters, condition: '' })}
          />
        )}
        {filters.companyOnly && (
          <FilterChip
            label="Только компании"
            onRemove={() => updateFilters({ ...filters, companyOnly: false })}
          />
        )}
        {filters.sellerType && (
          <FilterChip
            label={filters.sellerType === 'company' ? 'Компания' : 'Частное объявление'}
            onRemove={() => updateFilters({ ...filters, sellerType: '' })}
          />
        )}
        {filters.verifiedOnly && (
          <FilterChip
            label="Проверенные магазины"
            onRemove={() => updateFilters({ ...filters, verifiedOnly: false })}
          />
        )}
        {filters.companyId && (
          <FilterChip
            label={allCompanies.find((c) => c.id === filters.companyId)?.name ?? 'Компания'}
            onRemove={() => updateFilters({ ...filters, companyId: '' })}
          />
        )}
        {activeCatItems.map((item) => (
          <FilterChip
            key={item.key}
            label={`${item.label}: ${item.text}`}
            onRemove={() => updateFilters({
              ...filters,
              cat: withDependentReset(catDefs, filters.cat, item.key, undefined),
            })}
          />
        ))}
        {hasFilters && (
          <button type="button" className="ok-text-btn" onClick={resetFilters}>
            Сбросить всё
          </button>
        )}
      </div>

      {groupCategory && (
        <CategoryNav
          categories={categories}
          groupId={groupCategory.id}
          groupSlug={groupCategory.slug}
          categorySlug={categorySlug}
          parentSlug={parentCategory?.slug}
        />
      )}

      <div className="ok-listing-controls" style={{ justifyContent: 'flex-end', marginBottom: 18 }}>
        {user && (
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => setSavedOpen(true)}
            aria-haspopup="dialog"
            style={{ height: 38, padding: '0 16px', fontSize: 13 }}
          >
            <Bell size={17} />
            Подписка на поиск
          </button>
        )}
        <button
          type="button"
          className="btn btn-outline"
          onClick={openFilters}
          aria-haspopup="dialog"
          style={{ height: 38, padding: '0 16px', fontSize: 13 }}
        >
          <SlidersHorizontal size={17} />
          Фильтры
        </button>
        <label className="ok-sort-label">
          <span className="sr-only">Сортировка</span>
          <select
            value={sort ?? 'new'}
            onChange={(e) => navigate(buildUrl({
              slug: categorySlug,
              query: searchQuery,
              city: filters.city,
              sort: e.target.value,
              filters,
              sortBy: '',
              sortDir: 'desc',
            }))}
          >
            <option value="new">Сначала новые</option>
            <option value="popular">По популярности</option>
            <option value="price_asc">Сначала дешевле</option>
            <option value="price_desc">Сначала дороже</option>
          </select>
        </label>
        {sortableDefs.length > 0 && (
          <label className="ok-sort-label">
            <span className="sr-only">Сортировка по характеристике</span>
            <select
              value={sortBy ? `${sortBy}:${sortDir}` : ''}
              onChange={(e) => changeAttributeSort(e.target.value)}
            >
              <option value="">По дате</option>
              {sortableDefs.map((def) => (
                <optgroup key={def.id} label={def.label}>
                  <option value={`${def.key}:desc`}>по убыванию</option>
                  <option value={`${def.key}:asc`}>по возрастанию</option>
                </optgroup>
              ))}
            </select>
          </label>
        )}
      </div>

      <ListingGrid
        listings={visibleListings}
        loading={loading}
        loadingMore={loadingMore}
        hasMore={hasMore}
        onLoadMore={loadMore}
        empty={
          !loading && (
            <div className="ok-empty-state">
              <SearchPlaceholder />
              <h3>Пока ничего не нашлось</h3>
              <p>Попробуйте другой запрос или измените фильтры.</p>
              <button type="button" className="btn btn-primary" onClick={resetAll}>
                Показать все объявления
              </button>
            </div>
          )
        }
      />

      <FiltersDialog
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        categories={categories}
        categorySlug={draftCategory}
        onCategoryChange={(slug) => {
          if (slug !== draftCategory) patchDraft({ cat: {} });
          setDraftCategory(slug);
        }}
        value={draft}
        onChange={patchDraft}
        onApply={applyFilters}
        onReset={() => {
          setDraft({ ...EMPTY_FILTERS, city: city ?? '' });
          setDraftCategory('');
        }}
      >
        <label className="ok-field">
          Тип продавца
          <select
            value={draft.sellerType}
            onChange={(e) => patchDraft({ sellerType: e.target.value as '' | 'private' | 'company' })}
          >
            <option value="">Все продавцы</option>
            <option value="private">Частное объявление</option>
            <option value="company">Компания</option>
          </select>
        </label>

        <label className="ok-check-row">
          <input
            type="checkbox"
            checked={draft.verifiedOnly}
            onChange={(e) => patchDraft({ verifiedOnly: e.target.checked, sellerType: e.target.checked ? 'company' : draft.sellerType })}
          />
          Только проверенные магазины
        </label>

        <label className="ok-field">
          Продавец
          <select
            value={draft.companyId}
            onChange={(e) =>
              patchDraft({ companyId: e.target.value, companyOnly: e.target.value ? false : draft.companyOnly })
            }
          >
            <option value="">Все продавцы</option>
            {allCompanies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>

        <CategoryParams
          defs={catDefs}
          values={draft.cat}
          onChange={(cat) => patchDraft({ cat })}
        />
      </FiltersDialog>

      <SavedSearchesDialog
        open={savedOpen}
        onClose={() => setSavedOpen(false)}
        currentParams={savedParams}
        currentTitle={savedTitle}
        categories={categories}
      />
    </AppLayout>
  );
}

/** Подкатегории раздела — чипы шаблона над выдачей. */
function CategoryNav({
  categories,
  groupId,
  groupSlug,
  categorySlug,
  parentSlug,
}: {
  categories: Category[];
  groupId: string;
  groupSlug: string;
  categorySlug?: string;
  parentSlug?: string;
}) {
  const siblings = categories.filter((c) => c.parent_id === groupId && c.is_active && !c.is_archived);
  if (siblings.length === 0) return null;

  return (
    <div className="ok-active-filters" style={{ marginBottom: 18 }}>
      {parentSlug && (
        <button
          type="button"
          onClick={() => navigate(`/category/${parentSlug}`)}
          className="ok-chip"
          title="На уровень выше"
        >
          ← Все разделы
        </button>
      )}
      <button
        type="button"
        onClick={() => navigate(`/category/${groupSlug}`)}
        className={cn('ok-chip', groupSlug === categorySlug && 'selected')}
        aria-current={groupSlug === categorySlug ? 'page' : undefined}
      >
        Все
      </button>
      {siblings.map((sub) => {
        const Icon = categoryIcon(sub.icon);
        const active = sub.slug === categorySlug;
        return (
          <button
            key={sub.id}
            type="button"
            onClick={() => navigate(`/category/${sub.slug}`)}
            className={cn('ok-chip', active && 'selected')}
            aria-current={active ? 'page' : undefined}
          >
            <Icon size={14} />
            {sub.name}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Параметры категории в диалоге фильтров. defs приходят из единого реестра
 * category_filters; зависимые поля сбрасываются общей функцией
 * withDependentReset (например, смена марки очищает модель).
 */
function CategoryParams({
  defs,
  values,
  onChange,
}: {
  defs: AttributeDefinition[];
  values: FilterValues;
  onChange: (values: FilterValues) => void;
}) {
  if (defs.length === 0) return null;
  return (
    <div className="ok-field">
      Параметры
      <AttributeFields
        defs={defs}
        values={values}
        onChange={onChange}
        mode="filters"
      />
    </div>
  );
}

function FilterChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="ok-chip selected">
      {label}
      <button type="button" onClick={onRemove} aria-label={`Убрать фильтр «${label}»`}>
        <X size={13} />
      </button>
    </span>
  );
}

function pluralize(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few;
  return many;
}

function SearchPlaceholder() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="42"
      height="42"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}
