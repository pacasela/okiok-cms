
import { getErrorMessage } from '@/lib/utils';
import { useEffect, useState, useCallback } from 'react';
import { AppLayout } from '@/components/AppLayout';
import { ListingCard, ListingCardSkeleton } from '@/components/ListingCard';
import { OkModal } from '@/components/ui/OkModal';
import { toast } from '@/components/Toast';
import { useAuth } from '@/lib/auth';
import { navigate, withReturnUrl } from '@/lib/router';
import { useSEO } from '@/lib/seo';
import {
  fetchUserListings, fetchFavorites, updateProfile,
  deleteListing as deleteListingApi,
  fetchMyCompanies, fetchMyServices, getUserStories,
  fetchMyShopPromotions, fetchServices, buyCompanyService, updateCompany,
  fetchCompanyBySlug, fetchCompanyListings, fetchCompanyCategories,
  createCompanyCategory, updateCompanyCategory, deleteCompanyCategory,
  reorderCompanyCategories, fetchCompanyProducts, setListingCompanyCategory,
  uploadFile, getCompanyPaidServices, getMyShopDomain, getShopDomainRequest, releaseShopDomain,
  getCompanyAnalytics, getReviews, respondToReview, fetchCompanySubscriberCount,
  fetchCompanyVerification, createCompany,
  fetchCompanyPosts, createPost, updatePost, togglePostPin, deletePost,
  fetchCompanyStories, createStory, deleteStory, setCompanyShopOutOfStock, getStoryInfo,
  fetchCompanyActivity,
  getCompanyMembers, getCompanyInvites, inviteCompanyMember, revokeCompanyInvite,
  addCompanyMember, updateCompanyMember, removeCompanyMember,
  requestProfileDeletion, cancelProfileDeletion,
} from '@/lib/api';
import type { CompanyInvite, CompanyActivityEvent } from '@/lib/api';
import type {
  Listing, SiteSettings, Category, UserServiceOrder, MyCompany, PaidService,
  ShopPromotion, Company, CompanyCategory, CompanyVerificationInfo,
  CompanyServiceOrder, Review as CompanyReview, ShopDomainInfo,
  SocialLink, CompanyStory, CompanyPost, CompanyMember,
} from '@/lib/types';
import { formatPrice, formatDate, formatDateTime, formatExpiryDate, getStatusLabel, getStatusColor, cn, slugify } from '@/lib/utils';
import {
  Heart, Plus, Edit, Trash2, ArrowUp, ArrowDown, Star, Search as SearchIcon,
  Eye, Wallet, Package, Clock, Building2, ChevronRight, ChevronDown, Bell,
  User as UserIcon, UserPlus, ExternalLink, MessageSquare, LogOut, Play, Megaphone,
  Store, Upload, Check, X, Image as ImageIcon, RefreshCw, AlertCircle,
  ShieldCheck, Link2, Send, Globe, Users, Pin, Crown, BarChart3, TrendingUp,
} from 'lucide-react';
import { NotificationSettingsPanel } from '@/components/NotificationSettingsPanel';
import { UserStoriesPanel } from '@/components/UserStoriesPanel';
import { MaxNotificationSettingsPanel } from '@/components/MaxNotificationSettingsPanel';
import { VerifiedIcon } from '@/components/VerifiedIcon';
import { VerificationPanel } from '@/components/company/VerificationPanel';
import { CompanyAiBotPanel } from '@/components/company/CompanyAiBotPanel';
import { safeExternalUrl } from '@/lib/url';
import { CopyButton } from '@/components/ui/CopyButton';
import { SegmentedControl } from '@/components/ui/SegmentedControl';

interface DashboardPageProps {
  settings: SiteSettings | null;
  categories: Category[];
  route: { path: string; params: Record<string, string>; query: URLSearchParams };
  onSearch: (q: string, c: string) => void;
}

type ListingFilter = 'all' | 'active' | 'pending' | 'completed' | 'draft';

const LISTING_FILTERS: { key: ListingFilter; label: string }[] = [
  { key: 'all', label: 'Все' },
  { key: 'active', label: 'Активные' },
  { key: 'pending', label: 'На модерации' },
  { key: 'completed', label: 'Завершённые' },
  { key: 'draft', label: 'Черновики' },
];

interface Review {
  id: string;
  rating: number;
  title?: string | null;
  comment?: string | null;
  created_at: string;
  reviewer_name?: string | null;
}

/** GET /api/reviews/user/:id — отзывы, оставленные о пользователе. */
async function fetchMyReviews(userId: string): Promise<Review[]> {
  const { get } = await import('@/lib/http');
  const data = await get<{ reviews: Review[] }>(`/reviews/user/${encodeURIComponent(userId)}`);
  return data.reviews ?? [];
}

/** Русская плюрализация: plural(2, 'объявление', ...) → 'объявления'. */
function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

function getTab(path: string): string {
  if (path === '/dashboard/shop') return 'shop';
  if (path.includes('favorites')) return 'favorites';
  if (path.includes('stories')) return 'stories';
  if (path.includes('services')) return 'services';
  if (path.includes('shop-promo')) return 'shop-promo';
  if (path.includes('reviews')) return 'reviews';
  if (path.includes('profile')) return 'profile';
  return 'listings';
}

/**
 * Личный кабинет в оформлении шаблона: боковое меню разделов, заголовок
 * с балансом, плашка модерации, списки объявлений, избранное, отзывы,
 * услуги, шопсы и форма профиля. Логика и API прежние.
 */
export function DashboardPage({ settings, categories, route, onSearch }: DashboardPageProps) {
  const { user, profile, signOut, myCompanyId, loading: authLoading } = useAuth();
  // Личный кабинет и рабочее пространство компании — два режима одного
  // кабинета. Адреса /dashboard/company и /company/edit открывают режим компании.
  const companyRoute = route.path === '/dashboard/company' || route.path === '/company/edit';
  useSEO({
    title: `${companyRoute ? 'Кабинет компании' : 'Личный кабинет'} — ${settings?.site_name ?? 'Объявления'}`,
    noindex: true,
  });

  const [hasCompany, setHasCompany] = useState<boolean | null>(null);
  const [listings, setListings] = useState<Listing[]>([]);
  const [favorites, setFavorites] = useState<Listing[]>([]);
  const [services, setServices] = useState<UserServiceOrder[]>([]);
  const [myCompanies, setMyCompanies] = useState<MyCompany[]>([]);
  const [shopPromos, setShopPromos] = useState<ShopPromotion[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [storiesCount, setStoriesCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [companiesLoading, setCompaniesLoading] = useState(true);
  const mode: 'personal' | 'company' = companyRoute ? 'company' : 'personal';
  const setMode = (next: 'personal' | 'company') => navigate(next === 'company' ? '/dashboard/company' : '/dashboard');

  const tab = getTab(route.path);
  const initialFilter = (route.query.get('filter') as ListingFilter) || 'all';

  useEffect(() => {
    // Не редиректим, пока /auth/me ещё в полёте: иначе авторизованного
    // пользователя выбрасывает на /signin при каждом входе в кабинет.
    if (authLoading) return;
    if (!user) navigate(withReturnUrl('/dashboard'));
  }, [user, authLoading]);

  const loadAll = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    const [l, f, s, r, st] = await Promise.allSettled([
      fetchUserListings(user.id),
      fetchFavorites(),
      fetchMyServices(),
      fetchMyReviews(user.id),
      getUserStories(),
    ]);
    // allSettled проглатывает исключения — без этих веток любой сбой молча
    // превращался в «0 объявлений», то есть счётчики врали.
    if (l.status === 'fulfilled') setListings(l.value.filter((x) => !x.company_id));
    else console.error('[dashboard] объявления:', l.reason);
    if (f.status === 'fulfilled') setFavorites(f.value);
    else console.error('[dashboard] избранное:', f.reason);
    if (s.status === 'fulfilled') setServices(s.value);
    else console.error('[dashboard] услуги:', s.reason);
    if (r.status === 'fulfilled') setReviews(r.value);
    else console.error('[dashboard] отзывы:', r.reason);
    if (st.status === 'fulfilled') setStoriesCount(st.value.length);
    else console.error('[dashboard] сторисы:', st.reason);
    setLoading(false);
  }, [user]);

  useEffect(() => { loadAll(); }, [loadAll]);

  const loadShopPromos = useCallback(async () => {
    if (!user) return;
    setCompaniesLoading(true);
    const [companies, promos] = await Promise.allSettled([
      fetchMyCompanies(),
      fetchMyShopPromotions(),
    ]);
    if (companies.status === 'fulfilled') {
      setMyCompanies(companies.value);
      setHasCompany(companies.value.length > 0);
    } else {
      console.error('[dashboard] компании:', companies.reason);
    }
    if (promos.status === 'fulfilled') setShopPromos(promos.value);
    else console.error('[dashboard] реклама магазинов:', promos.reason);
    setCompaniesLoading(false);
  }, [user]);

  useEffect(() => { void loadShopPromos(); }, [loadShopPromos]);

  useEffect(() => {
    if (myCompanyId != null) { setHasCompany(!!myCompanyId); return; }
    let cancelled = false;
    fetchMyCompanies()
      .then((c) => { if (!cancelled) setHasCompany(Array.isArray(c) ? c.length > 0 : !!c); })
      .catch(() => { if (!cancelled) setHasCompany(false); });
    return () => { cancelled = true; };
  }, [myCompanyId]);

  const counts = {
    listings: listings.length,
    active: listings.filter((l) => l.status === 'active' || l.status === 'boosted').length,
    pending: listings.filter((l) => l.status === 'pending').length,
    completed: listings.filter((l) => l.status === 'completed').length,
    draft: listings.filter((l) => l.status === 'draft').length,
    favorites: favorites.length,
    services: services.filter((s) => s.status === 'active').length,
    reviews: reviews.length,
  };

  const avgRating = reviews.length
    ? reviews.reduce((s, r) => s + (Number(r.rating) || 0), 0) / reviews.length
    : 0;

  const MAIN = [
    { key: 'listings', label: 'Мои объявления', icon: Package, path: '/dashboard/listings', count: counts.listings },
    { key: 'favorites', label: 'Избранное', icon: Heart, path: '/dashboard/favorites', count: counts.favorites },
    { key: 'stories', label: 'Шопсы', icon: ExternalLink, path: '/dashboard/stories', count: storiesCount },
    { key: 'services', label: 'Услуги', icon: Star, path: '/dashboard/services', count: counts.services },
    {
      key: 'shop-promo',
      label: 'Реклама магазина',
      icon: Megaphone,
      path: '/dashboard/shop-promo',
      count: shopPromos.filter((p) => p.status === 'active' && new Date(p.expires_at).getTime() > Date.now()).length || null,
    },
    { key: 'reviews', label: 'Отзывы', icon: Star, path: '/dashboard/reviews', count: counts.reviews },
  ];
  const SECOND = [
    { key: 'messages', label: 'Сообщения', icon: MessageSquare, path: '/messages', count: null },
    { key: 'notifications', label: 'Уведомления', icon: Bell, path: '/notifications', count: null },
  ];
  const ACCOUNT = [
    { key: 'profile', label: 'Профиль', icon: UserIcon, path: '/dashboard/profile', count: null },
    { key: 'shop', label: 'Мой магазин', icon: Store, path: '/dashboard/shop', count: null },
    { key: 'wallet', label: 'Кошелёк', icon: Wallet, path: '/wallet', count: null },
    {
      key: 'company',
      label: hasCompany ? 'Компания' : 'Создать компанию',
      icon: hasCompany ? Building2 : UserPlus,
      path: '/dashboard/company',
      count: null,
    },
  ];

  const ALL_SECTIONS = [...MAIN, ...SECOND, ...ACCOUNT];
  const currentLabel = ALL_SECTIONS.find((s) => s.key === tab)?.label;
  const currentSection = ALL_SECTIONS.find((s) => s.key === tab);

  return (
    <AppLayout settings={settings} categories={categories} onSearch={onSearch}>
      <div className="ok-page-head ok-dash-head">
        <div>
          <p className="ok-eyebrow">{mode === 'company' ? 'Личный кабинет · Компания' : 'Личный кабинет'}</p>
          <h1>{mode === 'company' ? (hasCompany ? 'Кабинет компании' : 'Создание компании') : (currentLabel ?? 'Личный кабинет')}</h1>
        </div>
        <button
          type="button"
          className="btn btn-tonal ok-dash-balance"
          onClick={() => navigate('/wallet')}
          title="Открыть кошелёк"
          aria-label={`Кошелёк, баланс ${formatPrice(profile?.balance ?? 0, 'RUB')}. Открыть кошелёк`}
        >
          <Wallet size={17} />
          <span className="ok-dash-balance-label">Кошелёк</span>
          <span className="ok-dash-balance-value">{formatPrice(profile?.balance ?? 0, 'RUB')}</span>
          <ChevronRight size={16} className="ok-dash-balance-arrow" />
        </button>
      </div>

      <div className="ok-mode-switch-wrap">
        <SegmentedControl
          ariaLabel="Режим кабинета"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'personal', label: 'Личный' },
            { value: 'company', label: 'Компания', icon: <Building2 size={15} /> },
          ]}
          className="ok-mode-switch-segmented"
        />
      </div>

      {mode === 'company' ? (
        <CompanyWorkspace
          companies={myCompanies}
          loading={companiesLoading || loading || authLoading}
          promos={shopPromos}
          balance={Number(profile?.balance ?? 0)}
          shopDomainsEnabled={settings?.shop_domains_enabled !== false}
          onReload={loadShopPromos}
        />
      ) : (
        <>
      {!loading && counts.pending > 0 && tab !== 'listings' && (
        <button
          type="button"
          onClick={() => navigate('/dashboard/listings?filter=pending')}
          className="ok-notice"
        >
          <Clock size={15} />
          <span>
            {counts.pending} {plural(counts.pending, 'объявление', 'объявления', 'объявлений')} на модерации
          </span>
          <ChevronRight size={15} />
        </button>
      )}

      <div className="ok-dash">
        <aside>
          <button
            type="button"
            className="ok-dash-select"
            onClick={() => setMenuOpen(true)}
            aria-haspopup="dialog"
          >
            {currentSection && <currentSection.icon size={18} />}
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {currentLabel}
            </span>
            <ChevronDown size={16} />
          </button>

          <nav className="ok-side-nav" aria-label="Разделы кабинета">
            {MAIN.map((s) => <SideItem key={s.key} section={s} active={tab === s.key} loading={loading} />)}
            <div className="ok-side-divider" />
            {SECOND.map((s) => <SideItem key={s.key} section={s} active={tab === s.key} loading={loading} />)}
            <div className="ok-side-divider" />
            {ACCOUNT.map((s) => <SideItem key={s.key} section={s} active={tab === s.key} loading={loading} />)}
            <div className="ok-side-divider" />
            <button type="button" onClick={signOut} className="ok-side-item">
              <LogOut size={18} /> Выйти
            </button>
          </nav>
        </aside>

        <div style={{ minWidth: 0 }}>
          {tab === 'listings' && (
            <MyListingsTab
              listings={listings}
              loading={loading}
              counts={counts}
              initialFilter={initialFilter}
              onReload={loadAll}
            />
          )}
          {tab === 'favorites' && <FavoritesTab favorites={favorites} loading={loading} />}
          {tab === 'stories' && <ShopsTab />}
          {tab === 'services' && <ServicesTab orders={services} loading={loading} />}
          {tab === 'shop-promo' && (
            <ShopPromoTab
              promotions={shopPromos}
              companies={myCompanies}
              onChanged={loadShopPromos}
            />
          )}
          {tab === 'reviews' && <ReviewsTab reviews={reviews} loading={loading} avgRating={avgRating} />}
          {tab === 'profile' && <ProfileTab />}
          {tab === 'shop' && (
            <ShopTab
              companies={myCompanies}
              loading={loading || authLoading || companiesLoading}
              onReload={loadShopPromos}
            />
          )}
        </div>
      </div>
        </>
      )}

      <OkModal open={menuOpen} onClose={() => setMenuOpen(false)} title="Разделы">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {[MAIN, SECOND, ACCOUNT].map((group, gi) => (
            <div key={gi}>
              {gi > 0 && <div className="ok-side-divider" />}
              {group.map((s) => {
                const active = tab === s.key;
                return (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => { setMenuOpen(false); navigate(s.path); }}
                    className={cn('ok-side-item', active && 'active')}
                  >
                    <s.icon size={18} />
                    <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {s.label}
                    </span>
                    {!loading && s.count != null && <span className="ok-side-count">{s.count}</span>}
                  </button>
                );
              })}
            </div>
          ))}
          <div className="ok-side-divider" />
          <button
            type="button"
            onClick={() => { setMenuOpen(false); signOut(); }}
            className="ok-side-item"
          >
            <LogOut size={18} /> Выйти
          </button>
        </div>
      </OkModal>
    </AppLayout>
  );
}

function SideItem({ section, active, loading }: {
  section: { key: string; label: string; icon: typeof Package; path: string; count: number | null };
  active: boolean;
  loading: boolean;
}) {
  return (
    <button
      type="button"
      onClick={() => navigate(section.path)}
      className={cn('ok-side-item', active && 'active')}
      aria-current={active ? 'page' : undefined}
    >
      <section.icon size={18} />
      <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {section.label}
      </span>
      {!loading && section.count != null && <span className="ok-side-count">{section.count}</span>}
    </button>
  );
}

// =================== Мои объявления ===================
function MyListingsTab({
  listings, loading, counts, initialFilter, onReload,
}: {
  listings: Listing[];
  loading: boolean;
  counts: { listings: number; active: number; pending: number; completed: number; draft: number };
  initialFilter: ListingFilter;
  onReload: () => void | Promise<void>;
}) {
  const [filter, setFilter] = useState<ListingFilter>(initialFilter);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  useEffect(() => { setFilter(initialFilter); }, [initialFilter]);

  const filtered = listings.filter((l) => {
    if (filter === 'all') return true;
    if (filter === 'active') return l.status === 'active' || l.status === 'boosted';
    if (filter === 'completed') return l.status === 'completed';
    if (filter === 'pending') return l.status === 'pending';
    if (filter === 'draft') return l.status === 'draft';
    return true;
  });

  async function deleteListing() {
    if (!deleteId) return;
    try { await deleteListingApi(deleteId); setDeleteId(null); toast.success('Объявление удалено'); onReload(); }
    catch (e) { setDeleteId(null); toast.error(getErrorMessage(e, 'Ошибка')); }
  }

  return (
    <div>
      <div className="ok-active-filters" style={{ marginBottom: 16 }}>
        {LISTING_FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilter(f.key)}
            className={cn('ok-chip', filter === f.key && 'selected')}
            aria-pressed={filter === f.key}
          >
            {f.label}
            <span style={{ opacity: 0.85 }}>
              {f.key === 'all' ? counts.listings : counts[f.key]}
            </span>
          </button>
        ))}
        <button type="button" className="btn btn-primary" style={{ marginLeft: 'auto', height: 34, padding: '0 14px', fontSize: 12 }} onClick={() => navigate('/create')}>
          <Plus size={15} /> Подать
        </button>
      </div>

      {loading ? (
        <div className="ok-dash-list">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="ok-dash-row skeleton" style={{ height: 78 }} />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="ok-empty-inline">
          <Package size={28} />
          <p>{filter === 'all' ? 'Нет объявлений' : 'В этом разделе пусто'}</p>
          <p>{filter === 'all' ? 'Создайте первое объявление' : 'Попробуйте другой фильтр'}</p>
          {filter === 'all' && (
            <button type="button" className="btn btn-primary" style={{ marginTop: 14 }} onClick={() => navigate('/create')}>
              <Plus size={16} /> Подать объявление
            </button>
          )}
        </div>
      ) : (
        <div className="ok-dash-list">
          {filtered.map((l) => (
            <div key={l.id} className={cn('ok-dash-row', l.is_highlighted && 'highlighted')}>
              <button
                type="button"
                onClick={() => navigate(`/product/${l.slug}`)}
                className="ok-dash-thumb"
                aria-label={l.title}
              >
                {l.images?.[0]
                  ? <img src={l.images[0]} alt="" />
                  : <Package size={18} />}
              </button>

              <div className="ok-dash-info">
                <button type="button" onClick={() => navigate(`/product/${l.slug}`)} className="ok-dash-title">
                  {l.title}
                </button>
                <div className="ok-dash-meta">
                  <span className={cn('badge', getStatusColor(l.status))}>{getStatusLabel(l.status)}</span>
                  <span><Eye size={11} /> {l.views_count}</span>
                  <span>{formatDate(l.created_at)}</span>
                </div>
              </div>

              <span className="ok-dash-price">{formatPrice(l.price, l.currency)}</span>

              <div className="ok-dash-actions">
                <ActionBtn icon={<Edit size={15} />} title="Редактировать" onClick={() => navigate(`/edit/${l.id}`)} />
                <ActionBtn icon={<ArrowUp size={15} />} title="Поднять" onClick={() => navigate(`/promote/${l.id}`)} />
                <ActionBtn icon={<Star size={15} />} title="Продвинуть" onClick={() => navigate(`/promote/${l.id}`)} />
                <ActionBtn icon={<Trash2 size={15} />} title="Удалить" onClick={() => setDeleteId(l.id)} danger />
              </div>
            </div>
          ))}
        </div>
      )}

      <OkModal open={!!deleteId} onClose={() => setDeleteId(null)} title="Удалить объявление?">
        <p className="ok-modal-copy">Это действие нельзя отменить.</p>
        <div className="ok-form-actions">
          <button type="button" onClick={() => setDeleteId(null)} className="btn btn-tonal">Отмена</button>
          <button type="button" onClick={deleteListing} className="btn btn-danger">Удалить</button>
        </div>
      </OkModal>
    </div>
  );
}

// =================== Избранное ===================
function FavoritesTab({ favorites, loading }: { favorites: Listing[]; loading: boolean }) {
  if (!loading && favorites.length === 0) {
    return (
      <div className="ok-empty-inline">
        <Heart size={28} />
        <p>Избранное пусто</p>
        <p>Добавляйте объявления в избранное</p>
        <button type="button" className="btn btn-primary" style={{ marginTop: 14 }} onClick={() => navigate('/')}>
          <SearchIcon size={16} /> Найти объявления
        </button>
      </div>
    );
  }

  return (
    <div className="ok-listing-grid">
      {loading
        ? Array.from({ length: 8 }).map((_, i) => <ListingCardSkeleton key={i} />)
        : favorites.map((l) => <ListingCard key={l.id} listing={l} />)}
    </div>
  );
}

// =================== Отзывы ===================
function Stars({ value, size = 13 }: { value: number; size?: number }) {
  return (
    <span className="ok-stars">
      {Array.from({ length: 5 }).map((_, i) => (
        <Star
          key={i}
          size={size}
          fill={i < Math.round(value) ? 'currentColor' : 'none'}
          className={i < Math.round(value) ? undefined : 'off'}
        />
      ))}
    </span>
  );
}

function ReviewsTab({ reviews, loading, avgRating }: { reviews: Review[]; loading: boolean; avgRating: number }) {
  if (!loading && reviews.length === 0) {
    return (
      <div className="ok-empty-inline">
        <Star size={28} />
        <p>Отзывов пока нет</p>
        <p>Отзывы оставят другие пользователи</p>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {!loading && (
        <div className="ok-rating-summary">
          <strong>{avgRating.toFixed(1)}</strong>
          <div>
            <Stars value={avgRating} size={15} />
            <p className="ok-muted" style={{ fontSize: 12, marginTop: 3 }}>
              {reviews.length} {plural(reviews.length, 'отзыв', 'отзыва', 'отзывов')}
            </p>
          </div>
        </div>
      )}

      {loading ? (
        Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="ok-review-row skeleton" style={{ height: 96 }} />
        ))
      ) : (
        reviews.map((r) => (
          <div key={r.id} className="ok-review-row">
            <div className="ok-review-head">
              <strong>{r.reviewer_name || 'Пользователь'}</strong>
              <Stars value={Number(r.rating)} size={12} />
              <time>{formatDateTime(r.created_at)}</time>
            </div>
            {r.title && <p style={{ marginTop: 8, fontWeight: 600, fontSize: 13.5 }}>{r.title}</p>}
            {r.comment && <p className="ok-muted" style={{ marginTop: 5, fontSize: 13.5, lineHeight: 1.6 }}>{r.comment}</p>}
          </div>
        ))
      )}
    </div>
  );
}

// =================== Профиль ===================
function ProfileTab() {
  const { user, profile, refreshProfile } = useAuth();
  const [name, setName] = useState(profile?.name ?? '');
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const [birthday, setBirthday] = useState(profile?.birthday ?? '');
  const [saving, setSaving] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [activeSection, setActiveSection] = useState<'info' | 'notifications'>('info');

  useEffect(() => {
    if (profile) { setName(profile.name); setPhone(profile.phone); setBirthday(profile.birthday ?? ''); }
  }, [profile]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await updateProfile({ name, phone, birthday: birthday || null });
      toast.success('Профиль обновлён');
      refreshProfile();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Ошибка'));
    }
    setSaving(false);
  }

  // Удаление аккаунта: запрос ставит отметку, через 30 дней профиль
  // удаляется фоновым таймером. До этого срока удаление можно отменить.
  const deletionRequestedAt = profile?.deletion_requested_at
    ? new Date(profile.deletion_requested_at)
    : null;
  const deletionDate = deletionRequestedAt
    ? new Date(deletionRequestedAt.getTime() + 30 * 24 * 60 * 60 * 1000)
    : null;

  async function handleDeleteRequest() {
    setDeleting(true);
    try {
      await requestProfileDeletion();
      toast.success('Удаление запланировано через 30 дней');
      setDeleteOpen(false);
      refreshProfile();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось запросить удаление'));
    }
    setDeleting(false);
  }

  async function handleDeleteCancel() {
    try {
      await cancelProfileDeletion();
      toast.success('Удаление аккаунта отменено');
      refreshProfile();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось отменить удаление'));
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="ok-tabbar" style={{ marginBottom: 0 }}>
        {([
          { key: 'info' as const, label: 'Личные данные' },
          { key: 'notifications' as const, label: 'Уведомления' },
        ]).map((s) => (
          <button
            key={s.key}
            type="button"
            onClick={() => setActiveSection(s.key)}
            className={cn('ok-tab', activeSection === s.key && 'active')}
          >
            {s.label}
          </button>
        ))}
      </div>

      {activeSection === 'info' && (
        <>
        <form onSubmit={save} className="ok-form-card">
          <div className="ok-profile-card">
            <div className="ok-profile-avatar">
              {(profile?.name?.[0] ?? '?').toUpperCase()}
            </div>
            <div style={{ minWidth: 0 }}>
              <strong>{profile?.name || 'Пользователь'}</strong>
              <span>{user?.email}</span>
              {profile?.email_verified
                ? <span className="ok-verified">Email подтверждён</span>
                : <span className="ok-unverified">Email не подтверждён</span>}
            </div>
          </div>

          <h2>Личные данные</h2>
          <div className="ok-form-row">
            <label className="ok-field">
              <span>Имя <span style={{ color: 'var(--error)' }}>*</span></span>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ваше имя" />
            </label>
            <label className="ok-field">
              Дата рождения
              <input
                type="date"
                value={birthday}
                onChange={(e) => setBirthday(e.target.value)}
                max={new Date().toISOString().slice(0, 10)}
              />
            </label>
            <label className="ok-field">
              <span>Email <span style={{ color: 'var(--error)' }}>*</span></span>
              <input value={user?.email ?? ''} disabled />
            </label>
            <label className="ok-field">
              Телефон
              <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+7 900 000-00-00" />
            </label>
          </div>

          <div className="ok-form-actions">
            <button type="submit" disabled={saving} className="btn btn-primary">
              {saving ? 'Сохраняем…' : 'Сохранить изменения'}
            </button>
          </div>
        </form>

        {/* Опасная зона: отложенное удаление аккаунта (30 дней). */}
        <div
          className="ok-form-card"
          style={{ borderColor: 'color-mix(in srgb, var(--error) 40%, var(--outline))' }}
        >
          <h2>Удаление аккаунта</h2>
          {deletionDate ? (
            <>
              <p className="ok-muted" style={{ fontSize: 13 }}>
                Аккаунт и все данные будут удалены {deletionDate.toLocaleDateString('ru-RU')}.
                До этого момента удаление можно отменить.
              </p>
              <div className="ok-form-actions">
                <button type="button" className="btn btn-outline" onClick={() => void handleDeleteCancel()}>
                  Отменить удаление
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="ok-muted" style={{ fontSize: 13 }}>
                Профиль, объявления и магазины удалятся через 30 дней после запроса.
                В течение этого срока вы можете передумать и отменить удаление.
              </p>
              <div className="ok-form-actions">
                <button type="button" className="btn btn-danger" onClick={() => setDeleteOpen(true)}>
                  Удалить аккаунт
                </button>
              </div>
            </>
          )}
        </div>

        <OkModal open={deleteOpen} onClose={() => setDeleteOpen(false)} title="Удалить аккаунт?">
          <p className="ok-modal-copy">
            Аккаунт будет удалён через 30 дней. Объявления, магазины и данные профиля
            удалятся безвозвратно. До этого момента удаление можно отменить в личном кабинете.
          </p>
          <div className="ok-form-actions">
            <button type="button" className="btn btn-outline" onClick={() => setDeleteOpen(false)}>
              Оставить аккаунт
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={deleting}
              onClick={() => void handleDeleteRequest()}
            >
              {deleting ? 'Запрашиваем…' : 'Удалить через 30 дней'}
            </button>
          </div>
        </OkModal>
        </>
      )}

      {activeSection === 'notifications' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="ok-form-card">
            <h2>Общие уведомления</h2>
            <NotificationSettingsPanel />
          </div>
          <div className="ok-form-card">
            <h2>Max</h2>
            <MaxNotificationSettingsPanel />
          </div>
        </div>
      )}
    </div>
  );
}

// =================== Шопсы ===================
function ShopsTab() {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [storyInfo, setStoryInfo] = useState<{ free_limit: number; free_remaining: number; price_after_free: number } | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    import('@/lib/api').then(({ getStoryInfo }) => getStoryInfo())
      .then((info) => { if (!cancelled) setStoryInfo(info); })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [user]);

  async function refreshStories() {
    const { getStoryInfo } = await import('@/lib/api');
    try { setStoryInfo(await getStoryInfo()); } catch { /* ignore */ }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <h2 style={{ fontSize: 17 }}>Шопсы</h2>
        <button type="button" className="btn btn-tonal" style={{ height: 34, padding: '0 14px', fontSize: 12 }} onClick={() => navigate('/shops')}>
          <Play size={13} /> Смотреть ленту
        </button>
      </div>
      {storyInfo && (
        <div className="ok-panel" style={{ padding: '12px 16px' }}>
          <span className="ok-muted" style={{ fontSize: 13 }}>
            Бесплатных осталось: <b style={{ color: 'var(--text)' }}>{storyInfo.free_remaining}</b> из {storyInfo.free_limit}
            {storyInfo.free_remaining === 0 && <> · далее <b style={{ color: 'var(--primary)' }}>{storyInfo.price_after_free} ₽</b> за шопс</>}
          </span>
        </div>
      )}
      {loading ? (
        <div className="ok-panel skeleton" style={{ height: 96 }} />
      ) : (
        <div className="ok-form-card">
          <UserStoriesPanel onStoryCreated={refreshStories} />
        </div>
      )}
    </div>
  );
}

// =================== Реклама магазина ===================
function ShopPromoTab({ promotions, companies, onChanged }: {
  promotions: ShopPromotion[];
  companies: MyCompany[];
  onChanged: () => Promise<void>;
}) {
  const [packageServices, setPackageServices] = useState<PaidService[]>([]);
  const [loadingService, setLoadingService] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Реклама магазина больше не продаётся поштучно: она входит в пакеты
  // «Продвинутый» и «Премиум». Показываем реальные пакеты из каталога.
  useEffect(() => {
    let cancelled = false;
    fetchServices('package')
      .then((list) => {
        if (cancelled) return;
        setPackageServices(
          list
            .filter((s) => s.code === 'pkg_advanced' || s.code === 'pkg_premium')
            .sort((a, b) => Number(a.price) - Number(b.price))
        );
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoadingService(false); });
    return () => { cancelled = true; };
  }, []);

  const active = promotions.filter((p) => p.status === 'active' && new Date(p.expires_at).getTime() > Date.now());
  const goPricing = () => navigate('/pricing?tab=company');

  async function resubmit(companyId: string) {
    setBusyId(companyId);
    try {
      await updateCompany(companyId, { status: 'pending' });
      toast.success('Компания отправлена на повторную модерацию');
      await onChanged();
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось отправить на модерацию'));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="ok-promo-tab">
      <div className="ok-promo-hero">
        <span className="ok-promo-hero-icon"><Megaphone size={22} /></span>
        <div>
          <p className="ok-eyebrow">В пакетах для компаний</p>
          <h2>Реклама магазина на главной</h2>
          <p>
            Входит в пакеты «Продвинутый» и «Премиум». Магазин выходит в начало блока
            «Шопы (Магазины)» с бейджем «Продвигаемый магазин». Показы чередуются:
            первыми идут не более двух участников по очереди, остальные компании
            остаются в общей ленте.
          </p>
        </div>
      </div>

      <div className="ok-promo-block">
        <div className="ok-promo-block-head">
          <h3>Пакеты с рекламой магазина</h3>
          <button type="button" className="ok-text-btn" onClick={goPricing}>
            Все тарифы <ChevronRight size={14} />
          </button>
        </div>
        {loadingService ? (
          <div className="ok-promo-companies">
            <div className="ok-promo-company-row skeleton" style={{ height: 82 }} />
            <div className="ok-promo-company-row skeleton" style={{ height: 82 }} />
          </div>
        ) : packageServices.length === 0 ? (
          <div className="ok-empty-inline">
            <Package size={26} />
            <p>Пакеты временно недоступны</p>
            <button type="button" className="btn btn-primary" style={{ marginTop: 12 }} onClick={goPricing}>
              Открыть тарифы
            </button>
          </div>
        ) : (
          <div className="ok-promo-companies">
            {packageServices.map((p) => (
              <div key={p.id} className="ok-promo-company-row">
                <span className="ok-promo-company-logo"><Megaphone size={18} /></span>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <p style={{ fontSize: 13.5, fontWeight: 600 }}>Пакет «{p.name}»</p>
                  <p className="ok-muted" style={{ fontSize: 11.5, marginTop: 3 }}>{p.description}</p>
                  <p style={{ fontSize: 12.5, color: 'var(--primary)', fontWeight: 700, marginTop: 4 }}>
                    {formatPrice(p.price, p.currency)} / {p.duration_days} {plural(p.duration_days, 'день', 'дня', 'дней')}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ height: 34, padding: '0 14px', fontSize: 12, flexShrink: 0 }}
                  onClick={goPricing}
                >
                  Выбрать пакет
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="ok-promo-block">
        <div className="ok-promo-block-head">
          <h3>Мои магазины</h3>
          <button type="button" className="ok-text-btn" onClick={() => navigate('/dashboard/company')}>
            Управление компанией <ChevronRight size={14} />
          </button>
        </div>
        {companies.length === 0 ? (
          <div className="ok-empty-inline">
            <Building2 size={26} />
            <p>Реклама доступна бизнес-аккаунтам с компанией</p>
            <button type="button" className="btn btn-primary" style={{ marginTop: 12 }} onClick={() => navigate('/dashboard/company')}>
              Создать компанию
            </button>
          </div>
        ) : (
          <div className="ok-promo-companies">
            {companies.map((company) => {
              const promoted = active.some((p) => p.company_id === company.id);
              return (
                <div key={company.id} className="ok-promo-company-row">
                  <span className="ok-promo-company-logo">
                    {company.logo ? <img src={company.logo} alt="" /> : (company.name?.[0] ?? '?').toUpperCase()}
                  </span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <p style={{ fontSize: 13.5, fontWeight: 600 }}>{company.name}<VerifiedIcon company={company} /></p>
                    <p className="ok-muted" style={{ fontSize: 11.5, marginTop: 3 }}>
                      {company.status === 'active'
                        ? 'Компания активна'
                        : company.status === 'rejected'
                          ? 'Компания отклонена — отправьте на повторную модерацию'
                          : 'Ожидает модерации'}
                      {promoted ? ' · реклама активна' : ''}
                    </p>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    {company.status === 'rejected' && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ height: 34, padding: '0 14px', fontSize: 12 }}
                        disabled={busyId === company.id}
                        onClick={() => void resubmit(company.id)}
                      >
                        {busyId === company.id ? '…' : 'На модерацию'}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ height: 34, padding: '0 14px', fontSize: 12 }}
                      onClick={goPricing}
                    >
                      {promoted ? 'Продлить пакет' : 'Подключить пакет'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {active.length > 0 && (
        <div className="ok-promo-block">
          <div className="ok-promo-block-head">
            <h3>Активная реклама</h3>
            <span className="ok-muted" style={{ fontSize: 12 }}>{active.length} шт.</span>
          </div>
          <div className="ok-promo-companies">
            {active.map((p) => {
              const daysLeft = Math.max(0, Math.ceil((new Date(p.expires_at).getTime() - Date.now()) / 86400000));
              return (
                <div key={p.id} className="ok-service-row">
                  <div className="ok-service-icon"><Star size={18} /></div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <p style={{ fontSize: 13.5, fontWeight: 600 }}>{p.company_name ?? 'Магазин'}</p>
                    <p className="ok-muted" style={{ fontSize: 11.5, marginTop: 3 }}>
                      Показов ленты: {p.show_count} · последний показ {p.last_shown_at ? formatDate(p.last_shown_at) : 'ещё не было'}
                    </p>
                  </div>
                  <div style={{ flexShrink: 0, textAlign: 'right' }}>
                    <p style={{ fontSize: 13, color: daysLeft <= 3 ? 'var(--error)' : 'var(--muted)' }}>
                      {daysLeft} {plural(daysLeft, 'день', 'дня', 'дней')}
                    </p>
                    <p className="ok-muted" style={{ fontSize: 11 }}>до {formatExpiryDate(p.expires_at)}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// =================== Мои услуги ===================
function ServicesTab({ orders, loading }: { orders: UserServiceOrder[]; loading: boolean }) {
  const active = orders.filter((o) => o.status === 'active');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <p className="ok-muted" style={{ fontSize: 13 }}>
          Активных услуг: <b style={{ color: 'var(--text)' }}>{active.length}</b>
        </p>
        <button type="button" className="ok-text-btn" onClick={() => navigate('/pricing')}>
          Купить услуги <ChevronRight size={14} />
        </button>
      </div>

      {loading ? (
        Array.from({ length: 2 }).map((_, i) => (
          <div key={i} className="ok-service-row skeleton" style={{ height: 72 }} />
        ))
      ) : active.length === 0 ? (
        <div className="ok-empty-inline">
          <Star size={26} />
          <p>У вас нет активных услуг</p>
          <button type="button" className="btn btn-outline" style={{ marginTop: 12 }} onClick={() => navigate('/pricing')}>
            Посмотреть услуги
          </button>
        </div>
      ) : (
        active.map((o) => {
          const daysLeft = Math.max(0, Math.ceil((new Date(o.expires_at).getTime() - Date.now()) / 86400000));
          const soon = daysLeft <= 3;
          return (
            <div key={o.id} className="ok-service-row">
              <div className={cn('ok-service-icon', soon && 'soon')}>
                {o.type === 'boost' ? <ArrowUp size={18} /> : <Star size={18} />}
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <p style={{ fontSize: 13.5, fontWeight: 600 }}>{o.name}</p>
                <p className="ok-muted" style={{ fontSize: 12, marginTop: 3 }}>
                  {o.listing_title ? `Объявление: ${o.listing_title}` : 'На все объявления'}
                </p>
              </div>
              <div style={{ flexShrink: 0, textAlign: 'right' }}>
                <p style={{ fontSize: 13, color: soon ? 'var(--error)' : 'var(--muted)' }}>
                  {daysLeft} {plural(daysLeft, 'день', 'дня', 'дней')}
                </p>
                <p className="ok-muted" style={{ fontSize: 11 }}>
                  до {new Date(o.expires_at).toLocaleDateString('ru-RU')}
                </p>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}

// =================== Мой магазин: витрина, категории, товары ===================
const SHOP_DAYS = [
  { key: 'mon', label: 'Пн' }, { key: 'tue', label: 'Вт' }, { key: 'wed', label: 'Ср' },
  { key: 'thu', label: 'Чт' }, { key: 'fri', label: 'Пт' }, { key: 'sat', label: 'Сб' },
  { key: 'sun', label: 'Вс' },
];

function SocialLinksEditor({ links, onChange }: {
  links: SocialLink[];
  onChange: (links: SocialLink[]) => void;
}) {
  return (
    <div className="ok-cw-stack" style={{ gap: 8 }}>
      {links.map((s, i) => (
        <div key={i} className="ok-shop-cat-row" style={{ gap: 8 }}>
          <select
            className="ok-shop-cat-input"
            aria-label="Соцсеть"
            value={s.platform}
            onChange={(e) => {
              const next = [...links];
              next[i] = { ...s, platform: e.target.value };
              onChange(next);
            }}
            style={{ flex: '0 0 140px' }}
          >
            <option value="vk">VK</option>
            <option value="telegram">Telegram</option>
            <option value="instagram">Instagram</option>
            <option value="youtube">YouTube</option>
            <option value="facebook">Facebook</option>
          </select>
          <input
            className="ok-shop-cat-input"
            style={{ flex: 1, minWidth: 0 }}
            value={s.url}
            onChange={(e) => {
              const next = [...links];
              next[i] = { ...s, url: e.target.value };
              onChange(next);
            }}
            placeholder="https://..."
            aria-label="Ссылка на соцсеть"
          />
          <button type="button" className="ok-icon-action danger" title="Удалить" aria-label="Удалить соцсеть"
            onClick={() => onChange(links.filter((_, idx) => idx !== i))}>
            <X size={15} />
          </button>
        </div>
      ))}
      <div>
        <button type="button" className="btn btn-outline"
          onClick={() => onChange([...links, { platform: 'vk', url: '' }])}>
          <Plus size={15} /> Добавить соцсеть
        </button>
      </div>
    </div>
  );
}

function ShopTab({ companies, loading, onReload, section = 'all', companyId: companyIdProp }: {
  companies: MyCompany[];
  loading: boolean;
  onReload: () => Promise<void>;
  section?: 'all' | 'showcase' | 'products' | 'categories';
  companyId?: string | null;
}) {
  const { user } = useAuth();
  const selectedCompany = companyIdProp
    ? companies.find((c) => c.id === companyIdProp) ?? null
    : companies.find((c) => c.is_owner || c.role === 'owner' || c.user_id === user?.id) ?? companies[0] ?? null;
  const companyId = selectedCompany?.id ?? null;
  const isCompanyOwner = !!selectedCompany &&
    (selectedCompany.is_owner === true || selectedCompany.role === 'owner' || selectedCompany.user_id === user?.id);
  // Права модератора: can_manage_products — категории витрины,
  // can_manage_listings — товары/объявления. Владелец может всё.
  const canManageCategories = isCompanyOwner || !!selectedCompany?.can_manage_products;
  const canManageProducts = isCompanyOwner || !!selectedCompany?.can_manage_listings;
  // Раздел «Мой магазин» показывает всё сразу; рабочее пространство компании
  // использует те же панели по одной, без дублирования логики.
  const showAll = section === 'all';
  const showShowcase = (showAll || section === 'showcase') && isCompanyOwner;
  const showCategories = (showAll || section === 'categories') && canManageCategories;
  const showProducts = (showAll || section === 'products') && canManageProducts;

  const [company, setCompany] = useState<Company | null>(null);
  const [categories, setCategories] = useState<CompanyCategory[]>([]);
  const [products, setProducts] = useState<Listing[]>([]);
  const [loadingShop, setLoadingShop] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Форма управления витриной
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [logo, setLogo] = useState('');
  const [cover, setCover] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [website, setWebsite] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [hours, setHours] = useState<Record<string, string>>({});
  const [socialLinks, setSocialLinks] = useState<SocialLink[]>([]);

  // Категории
  const [newCategory, setNewCategory] = useState('');
  const [editCategoryId, setEditCategoryId] = useState<string | null>(null);
  const [editCategoryName, setEditCategoryName] = useState('');
  const [deleteCategoryId, setDeleteCategoryId] = useState<string | null>(null);
  const [productQuery, setProductQuery] = useState('');
  const [productStatus, setProductStatus] = useState('all');
  const [deleteProductId, setDeleteProductId] = useState<string | null>(null);
  const [busyProductId, setBusyProductId] = useState<string | null>(null);

  useEffect(() => {
    if (!companyId) { setLoadingShop(false); return; }
    let cancelled = false;
    setLoadingShop(true);
    (async () => {
      const [full, cats, fresh, legacy] = await Promise.all([
        fetchCompanyBySlug(companyId).catch(() => null),
        fetchCompanyCategories(companyId).catch(() => []),
        fetchCompanyProducts(companyId, { limit: 100 }).catch(() => ({ listings: [], total: 0 })),
        fetchCompanyListings(companyId).catch(() => []),
      ]);
      if (cancelled) return;
      const mine = companies.find((c) => c.id === companyId);
      // Даже если GET /companies/:id недоступен, категории и товары всё равно
      // показываем — витрина работает и на новых эндпоинтах.
      const fallback: Company | null = mine ? {
        id: mine.id, user_id: mine.user_id, name: mine.name, slug: mine.slug,
        logo: mine.logo ?? '', cover_image: mine.cover_image ?? '', description: mine.description ?? '',
        phone: mine.phone ?? '', email: mine.email ?? '', website: mine.website ?? '',
        social_links: mine.social_links ?? [], address: mine.address ?? '', city: mine.city ?? '',
        working_hours: (mine.working_hours as Record<string, string>) ?? {}, rating: mine.rating ?? 0, reviews_count: 0,
        is_verified: !!mine.is_verified, is_active: mine.is_active !== false,
        status: mine.status, created_at: '', updated_at: '',
      } : null;
      const resolved = full ?? fallback;
      setCompany(resolved);
      setCategories(cats);
      const merged = new Map<string, Listing>();
      [...fresh.listings, ...legacy].forEach((l) => { if (l?.id && !merged.has(l.id)) merged.set(l.id, l); });
      setProducts([...merged.values()]);
      if (resolved) {
        setName(resolved.name ?? '');
        setDescription(resolved.description ?? '');
        setLogo(resolved.logo ?? '');
        setCover(resolved.cover_image ?? '');
        setPhone(resolved.phone ?? '');
        setEmail(resolved.email ?? '');
        setWebsite(resolved.website ?? '');
        setAddress(resolved.address ?? '');
        setCity(resolved.city ?? '');
        setHours(resolved.working_hours ?? {});
        setSocialLinks(Array.isArray(resolved.social_links) ? resolved.social_links : []);
      } else {
        setSocialLinks([]);
      }
      setLoadingShop(false);
    })();
    return () => { cancelled = true; };
    // companies меняется только при повторной загрузке кабинета.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  async function uploadImage(e: React.ChangeEvent<HTMLInputElement>, apply: (url: string) => void) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      apply(await uploadFile(file));
      toast.success('Изображение загружено');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось загрузить изображение'));
    }
  }

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!company) return;
    if (!name.trim()) { toast.error('Укажите название магазина'); return; }
    setSaving(true);
    try {
      await updateCompany(company.id, {
        name: name.trim(),
        description: description.trim(),
        logo,
        cover_image: cover,
        phone,
        email,
        website,
        address,
        city,
        working_hours: hours,
        social_links: socialLinks.filter((l) => l.url.trim()).map((l) => ({ platform: l.platform, url: l.url.trim() })),
      });
      toast.success('Настройки витрины сохранены');
      await onReload();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось сохранить настройки'));
    } finally {
      setSaving(false);
    }
  }

  async function addCategory() {
    if (!company || !newCategory.trim() || busyId === 'new') return;
    setBusyId('new');
    try {
      const created = await createCompanyCategory(company.id, newCategory);
      setCategories((prev) => [...prev, created]);
      setNewCategory('');
      toast.success('Категория добавлена');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось добавить категорию'));
    } finally {
      setBusyId(null);
    }
  }

  async function saveCategory(id: string) {
    if (!company || !editCategoryName.trim()) return;
    setBusyId(id);
    try {
      const updated = await updateCompanyCategory(company.id, id, { name: editCategoryName.trim() });
      setCategories((prev) => prev.map((c) => c.id === id ? { ...c, ...updated } : c));
      setEditCategoryId(null);
      toast.success('Категория обновлена');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось переименовать категорию'));
    } finally {
      setBusyId(null);
    }
  }

  async function removeCategory() {
    if (!company || !deleteCategoryId) return;
    const id = deleteCategoryId;
    setBusyId(id);
    try {
      await deleteCompanyCategory(company.id, id);
      setCategories((prev) => prev.filter((c) => c.id !== id));
      setProducts((prev) => prev.map((p) =>
        p.company_category_id === id ? { ...p, company_category_id: null } : p));
      toast.success('Категория удалена');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось удалить категорию'));
    } finally {
      setBusyId(null);
      setDeleteCategoryId(null);
    }
  }

  async function moveCategory(index: number, direction: -1 | 1) {
    if (!company) return;
    const target = index + direction;
    if (target < 0 || target >= categories.length) return;
    const next = [...categories];
    [next[index], next[target]] = [next[target], next[index]];
    setCategories(next);
    try {
      await reorderCompanyCategories(company.id, next.map((c) => c.id));
      toast.success('Порядок категорий сохранён');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось сохранить порядок'));
      setCategories(await fetchCompanyCategories(company.id));
    }
  }

  async function assignCategory(listing: Listing, categoryId: string) {
    const previous = listing.company_category_id ?? null;
    const value = categoryId || null;
    setProducts((prev) => prev.map((p) => p.id === listing.id ? { ...p, company_category_id: value } : p));
    try {
      await setListingCompanyCategory(listing.id, value);
      toast.success(value ? 'Категория магазина назначена' : 'Категория снята');
    } catch (err) {
      setProducts((prev) => prev.map((p) => p.id === listing.id ? { ...p, company_category_id: previous } : p));
      toast.error(getErrorMessage(err, 'Не удалось изменить категорию товара'));
    }
  }

  async function removeProduct() {
    if (!deleteProductId) return;
    const id = deleteProductId;
    setBusyProductId(id);
    try {
      await deleteListingApi(id);
      setProducts((prev) => prev.filter((p) => p.id !== id));
      toast.success('Товар удалён');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось удалить товар'));
    } finally {
      setBusyProductId(null);
      setDeleteProductId(null);
    }
  }

  const productQueryText = productQuery.trim().toLowerCase();
  const visibleProducts = products.filter((l) => {
    if (productQueryText && !l.title.toLowerCase().includes(productQueryText)) return false;
    if (productStatus === 'active') return l.status === 'active' || l.status === 'boosted';
    if (productStatus !== 'all' && l.status !== productStatus) return false;
    return true;
  });

  if (loading || loadingShop) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {[0, 1, 2].map((i) => <div key={i} className="ok-form-card skeleton" style={{ height: 150 }} />)}
      </div>
    );
  }

  if (!company) {
    return (
      <div className="ok-empty-inline">
        <Store size={28} />
        <p>У вас пока нет магазина</p>
        <p>Создайте компанию, чтобы управлять витриной, категориями и товарами.</p>
        <button type="button" className="btn btn-primary" style={{ marginTop: 14 }}
          onClick={() => navigate('/dashboard/company')}>
          <Building2 size={16} /> Создать компанию
        </button>
      </div>
    );
  }

  return (
    <div className="ok-shop-admin">
      {/* --- Управление витриной --- */}
      {showShowcase && (<form className="ok-form-card" onSubmit={saveSettings}>
        <div className="ok-shop-admin-head">
          <div>
            <p className="ok-eyebrow">Витрина · <span style={{ display: 'inline-flex', alignItems: 'center', verticalAlign: 'middle' }}>{company.name}<VerifiedIcon company={company} size={13} /></span></p>
            <h2>Управление магазином</h2>
            <p className="ok-muted" style={{ fontSize: 13 }}>
              Название, описание, обложка и контакты — всё это увидят покупатели на странице магазина.
            </p>
          </div>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Сохраняем…' : 'Сохранить'}
          </button>
        </div>

        <div className="ok-shop-media">
          <label className="ok-shop-media-tile">
            {cover ? <img src={cover} alt="" /> : <span className="ok-shop-media-empty"><ImageIcon size={22} /> Обложка</span>}
            <input type="file" accept="image/*" hidden
              onChange={(e) => void uploadImage(e, setCover)} />
            <span className="ok-shop-media-label"><Upload size={13} /> Обложка</span>
          </label>
          <label className="ok-shop-media-tile logo">
            {logo ? <img src={logo} alt="" /> : <span className="ok-shop-media-empty"><Store size={22} /> Логотип</span>}
            <input type="file" accept="image/*" hidden
              onChange={(e) => void uploadImage(e, setLogo)} />
            <span className="ok-shop-media-label"><Upload size={13} /> Логотип</span>
          </label>
          <div className="ok-shop-media-hint">
            <strong>Оформление витрины</strong>
            <p>Обложка — широкое изображение в шапке, логотип — квадратный знак магазина. Загруженные файлы сохраняются вместе с настройками.</p>
          </div>
        </div>

        <div className="ok-form-row">
          <label className="ok-field">
            <span>Название магазина <span style={{ color: 'var(--error)' }}>*</span></span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Название" />
          </label>
          <label className="ok-field">
            Телефон
            <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+7 900 000-00-00" />
          </label>
          <label className="ok-field">
            Email
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="shop@example.com" />
          </label>
          <label className="ok-field">
            Сайт
            <input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://example.com" />
          </label>
          <label className="ok-field full" style={{ gridColumn: '1 / -1' }}>
            Адрес
            <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Город, улица, дом" />
            <input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Город магазина (для фильтра шопсов)" />
          </label>
          <label className="ok-field" style={{ gridColumn: '1 / -1' }}>
            Описание
            <textarea value={description} onChange={(e) => setDescription(e.target.value)}
              rows={4} placeholder="Расскажите покупателям о магазине" />
          </label>
        </div>

        <h3 className="ok-shop-subhead"><Clock size={16} /> График работы</h3>
        <div className="ok-shop-hours-edit">
          {SHOP_DAYS.map((day) => (
            <label key={day.key} className="ok-field">
              <span>{day.label}</span>
              <input value={hours[day.key] ?? ''}
                onChange={(e) => setHours((prev) => ({ ...prev, [day.key]: e.target.value }))}
                placeholder="09:00–18:00 или Выходной" />
            </label>
          ))}
        </div>

        <h3 className="ok-shop-subhead"><Link2 size={16} /> Соцсети</h3>
        <SocialLinksEditor links={socialLinks} onChange={setSocialLinks} />
      </form>)}

      {showAll && !showShowcase && !showCategories && !showProducts && (
        <div className="ok-empty-inline">
          <Store size={26} />
          <p>У вас нет прав на управление витриной</p>
          <p>Владелец компании может выдать права модератору в разделе «Сотрудники и приглашения».</p>
          {company.slug && (
            <button type="button" className="btn btn-outline" style={{ marginTop: 12 }}
              onClick={() => navigate(`/company/${company.slug}`)}>
              <ExternalLink size={15} /> Открыть страницу магазина
            </button>
          )}
        </div>
      )}

      {showAll && <VerificationPanel company={company} onChanged={onReload} />}

      {/* --- Категории товаров --- */}
      {showCategories && (<section className="ok-form-card">
        <div className="ok-shop-admin-head">
          <div>
            <p className="ok-eyebrow">Структура витрины</p>
            <h2>Категории товаров</h2>
            <p className="ok-muted" style={{ fontSize: 13 }}>
              Категории помогают покупателям быстро найти нужный товар. Порядок можно менять стрелками.
            </p>
          </div>
          <span className="ok-side-count">{categories.length}</span>
        </div>

        <div className="ok-shop-category-add">
          <input value={newCategory} onChange={(e) => setNewCategory(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void addCategory(); } }}
            placeholder="Название новой категории" aria-label="Название новой категории" />
          <button type="button" className="btn btn-primary" onClick={() => void addCategory()}
            disabled={!newCategory.trim() || busyId === 'new'}>
            <Plus size={16} /> Добавить
          </button>
        </div>

        {categories.length === 0 ? (
          <div className="ok-empty-inline">
            <Store size={26} />
            <p>Категорий пока нет</p>
            <p>Добавьте первую категорию, чтобы разложить товары по разделам витрины.</p>
          </div>
        ) : (
          <div className="ok-shop-cat-list">
            {categories.map((c, index) => (
              <div key={c.id} className="ok-shop-cat-row">
                <div className="ok-shop-cat-order">
                  <button type="button" aria-label="Выше" title="Выше"
                    disabled={index === 0} onClick={() => void moveCategory(index, -1)}>
                    <ArrowUp size={14} />
                  </button>
                  <button type="button" aria-label="Ниже" title="Ниже"
                    disabled={index === categories.length - 1} onClick={() => void moveCategory(index, 1)}>
                    <ArrowDown size={14} />
                  </button>
                </div>
                {editCategoryId === c.id ? (
                  <>
                    <input className="ok-shop-cat-input" autoFocus value={editCategoryName}
                      onChange={(e) => setEditCategoryName(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') void saveCategory(c.id); }}
                      aria-label="Новое название категории" />
                    <button type="button" className="ok-icon-action" title="Сохранить" aria-label="Сохранить"
                      disabled={busyId === c.id} onClick={() => void saveCategory(c.id)}>
                      <Check size={15} />
                    </button>
                    <button type="button" className="ok-icon-action" title="Отмена" aria-label="Отмена"
                      onClick={() => setEditCategoryId(null)}>
                      <X size={15} />
                    </button>
                  </>
                ) : (
                  <>
                    <span className="ok-shop-cat-name">{c.name}</span>
                    <span className="ok-shop-cat-count">{c.products_count ?? 0} шт.</span>
                    <button type="button" className="ok-icon-action" title="Переименовать" aria-label="Переименовать"
                      onClick={() => { setEditCategoryId(c.id); setEditCategoryName(c.name); }}>
                      <Edit size={15} />
                    </button>
                    <button type="button" className="ok-icon-action danger" title="Удалить" aria-label="Удалить"
                      onClick={() => setDeleteCategoryId(c.id)}>
                      <Trash2 size={15} />
                    </button>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </section>)}

      {/* --- Товары магазина --- */}
      {showProducts && (<section className="ok-form-card">
        <div className="ok-shop-admin-head">
          <div>
            <p className="ok-eyebrow">Ассортимент</p>
            <h2>Товары магазина</h2>
            <p className="ok-muted" style={{ fontSize: 13 }}>
              Назначайте внутреннюю категорию каждому товару и следите за статусом модерации.
            </p>
          </div>
          <button type="button" className="btn btn-primary"
            onClick={() => navigate(`/create?company_id=${encodeURIComponent(company.id)}`)}>
            <Plus size={16} /> Добавить товар
          </button>
        </div>

        <div className="ok-product-tools">
          <input value={productQuery} onChange={(e) => setProductQuery(e.target.value)}
            placeholder="Поиск по названию товара" aria-label="Поиск товаров" />
          <select value={productStatus} onChange={(e) => setProductStatus(e.target.value)}
            aria-label="Фильтр по статусу">
            <option value="all">Все статусы</option>
            <option value="active">Активные</option>
            <option value="pending">На модерации</option>
            <option value="draft">Черновики</option>
            <option value="completed">Завершённые</option>
            <option value="blocked">Заблокированные</option>
          </select>
          {(productQuery || productStatus !== 'all') && (
            <button type="button" className="btn btn-tonal"
              onClick={() => { setProductQuery(''); setProductStatus('all'); }}>
              <X size={14} /> Сбросить
            </button>
          )}
        </div>

        {visibleProducts.length === 0 ? (
          <div className="ok-empty-inline">
            <Package size={26} />
            <p>{products.length === 0 ? 'Товаров пока нет' : 'Ничего не найдено'}</p>
            <p>{products.length === 0
              ? 'Добавьте первый товар — после модерации он появится на витрине.'
              : 'Измените поиск или фильтр по статусу.'}</p>
            {products.length === 0 ? (
              <button type="button" className="btn btn-outline" style={{ marginTop: 12 }}
                onClick={() => navigate(`/create?company_id=${encodeURIComponent(company.id)}`)}>
                <Plus size={16} /> Добавить товар
              </button>
            ) : (
              <button type="button" className="btn btn-tonal" style={{ marginTop: 12 }}
                onClick={() => { setProductQuery(''); setProductStatus('all'); }}>
                Сбросить фильтры
              </button>
            )}
          </div>
        ) : (
          <div className="ok-shop-product-list">
            {visibleProducts.map((l) => (
              <div key={l.id} className="ok-shop-product-row">
                <button type="button" className="ok-dash-thumb" onClick={() => navigate(`/product/${l.slug}`)}
                  aria-label={l.title}>
                  {l.images?.[0] ? <img src={l.images[0]} alt="" /> : <Package size={18} />}
                </button>
                <div className="ok-shop-product-info">
                  <button type="button" className="ok-dash-title" onClick={() => navigate(`/product/${l.slug}`)}>
                    {l.title}
                  </button>
                  <div className="ok-dash-meta">
                    <span className={cn('badge', getStatusColor(l.status))}>{getStatusLabel(l.status)}</span>
                    <span>{formatPrice(l.price, l.currency)}</span>
                    <span><Eye size={11} /> {l.views_count}</span>
                  </div>
                </div>
                <label className="ok-shop-product-cat">
                  <span>Категория магазина</span>
                  <select value={l.company_category_id ?? ''}
                    onChange={(e) => void assignCategory(l, e.target.value)}>
                    <option value="">Без категории</option>
                    {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>
                <button type="button" className="ok-icon-action" title="Редактировать"
                  aria-label="Редактировать" onClick={() => navigate(`/edit/${l.id}`)}>
                  <Edit size={15} />
                </button>
                <button type="button" className="ok-icon-action danger" title="Удалить"
                  aria-label="Удалить товар" onClick={() => setDeleteProductId(l.id)}>
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>)}

      <OkModal open={!!deleteCategoryId} onClose={() => setDeleteCategoryId(null)} title="Удалить категорию?">
        <p className="ok-modal-copy">Товары останутся на витрине, но потеряют эту категорию.</p>
        <div className="ok-form-actions">
          <button type="button" className="btn btn-tonal" onClick={() => setDeleteCategoryId(null)}>Отмена</button>
          <button type="button" className="btn btn-danger" onClick={() => void removeCategory()}>Удалить</button>
        </div>
      </OkModal>

      <OkModal open={!!deleteProductId} onClose={() => setDeleteProductId(null)} title="Удалить товар?">
        <p className="ok-modal-copy">Товар будет удалён с витрины. Это действие нельзя отменить.</p>
        <div className="ok-form-actions">
          <button type="button" className="btn btn-tonal" onClick={() => setDeleteProductId(null)}>Отмена</button>
          <button type="button" className="btn btn-danger" disabled={!!busyProductId}
            onClick={() => void removeProduct()}>
            {busyProductId ? 'Удаляем…' : 'Удалить'}
          </button>
        </div>
      </OkModal>
    </div>
  );
}

// =================== Shared ===================
function ActionBtn({ icon, title, onClick, danger }: { icon: React.ReactNode; title: string; onClick: () => void; danger?: boolean }) {
  return (
    <button type="button" onClick={onClick} title={title} aria-label={title} className={cn('ok-icon-action', danger && 'danger')}>
      {icon}
    </button>
  );
}

// =================== Рабочее пространство компании ===================
type CompanySectionKey =
  | 'overview' | 'showcase' | 'products' | 'categories' | 'stories' | 'posts'
  | 'reviews' | 'analytics' | 'activity'
  | 'verification' | 'services' | 'ai' | 'promo' | 'members' | 'settings';

const COMPANY_SECTIONS: { key: CompanySectionKey; label: string; hint: string }[] = [
  { key: 'overview', label: 'Обзор', hint: 'Ключевые цифры, быстрые действия и последние события магазина.' },
  { key: 'showcase', label: 'Витрина магазина', hint: 'Название, описание, обложка, логотип, контакты, соцсети и график работы.' },
  { key: 'products', label: 'Товары', hint: 'Ассортимент витрины с поиском, категориями и статусами модерации.' },
  { key: 'categories', label: 'Категории товаров', hint: 'Структура витрины: добавление, переименование и порядок разделов.' },
  { key: 'stories', label: 'Шопсы', hint: 'Короткие видео магазина с привязкой к товару и остатками «Нет в наличии».' },
  { key: 'posts', label: 'Посты', hint: 'Публикации магазина: создание, редактирование, закрепление.' },
  { key: 'reviews', label: 'Отзывы и вопросы', hint: 'Отзывы покупателей о магазине и ответы на них.' },
  { key: 'analytics', label: 'Аналитика', hint: 'Просмотры, контакты, избранное и города за выбранный период.' },
  { key: 'activity', label: 'Активность', hint: 'Что происходило в компании: товары, шопсы, посты, подписчики и сотрудники.' },
  { key: 'verification', label: 'Верификация', hint: 'Заявка на подтверждение реквизитов администрацией.' },
  { key: 'services', label: 'Услуги и подписки', hint: 'Активные услуги, даты окончания, SEO-ссылка и поддомен.' },
  { key: 'ai', label: 'AI-помощник', hint: 'Платный бот в чате на GigaChat: подключение, инструкции и проверка ответов.' },
  { key: 'promo', label: 'Реклама магазина', hint: 'Продвижение витрины в блоке «Шопы» на главной.' },
  { key: 'members', label: 'Сотрудники и приглашения', hint: 'Участники компании, права модераторов и передача владения.' },
  { key: 'settings', label: 'Настройки', hint: 'Контакты, соцсети, описание и уведомления.' },
];

interface CompanyAccess {
  owner: boolean;
  products: boolean;
  categories: boolean;
  stories: boolean;
  reviews: boolean;
}

/** Эффективные права пользователя в компании: владелец может всё, модератор — по флагам. */
function companyAccess(c: MyCompany, userId?: string): CompanyAccess {
  const owner = c.is_owner === true || c.role === 'owner' || (!!userId && c.user_id === userId);
  return {
    owner,
    products: owner || c.can_manage_listings === true,
    categories: owner || c.can_manage_products === true,
    stories: owner || c.can_manage_stories === true,
    reviews: owner || c.can_respond_reviews === true,
  };
}

function sectionAllowed(key: CompanySectionKey, a: CompanyAccess): boolean {
  switch (key) {
    case 'showcase':
    case 'verification':
    case 'services':
    case 'ai':
    case 'promo':
    case 'members':
    case 'settings':
      return a.owner;
    case 'products':
      return a.products;
    case 'categories':
      return a.categories;
    case 'stories':
    case 'posts':
      return a.stories;
    case 'reviews':
      return a.reviews;
    default:
      return true;
  }
}

function CompanyPanel({ title, hint, action, children }: {
  title: React.ReactNode;
  hint?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="ok-cw-panel">
      <header className="ok-cw-panel-head">
        <div>
          <h3>{title}</h3>
          {hint && <p className="ok-muted" style={{ fontSize: 12.5, marginTop: 3 }}>{hint}</p>}
        </div>
        {action}
      </header>
      <div className="ok-cw-panel-body">{children}</div>
    </section>
  );
}

function LoadError({ message, onRetry }: { message?: string; onRetry: () => void }) {
  return (
    <div className="ok-cw-error">
      <AlertCircle size={18} />
      <span>{message ?? 'Не удалось загрузить данные.'}</span>
      <button type="button" className="btn btn-tonal" onClick={onRetry}>
        <RefreshCw size={14} /> Повторить
      </button>
    </div>
  );
}

function CompanyWorkspace({ companies, loading, promos, balance, shopDomainsEnabled, onReload }: {
  companies: MyCompany[];
  loading: boolean;
  promos: ShopPromotion[];
  balance: number;
  shopDomainsEnabled: boolean;
  onReload: () => Promise<void>;
}) {
  const { user } = useAuth();
  const [section, setSection] = useState<CompanySectionKey>('overview');
  const [selectedCompanyId, setSelectedCompanyId] = useState<string | null>(null);
  // Если компаний несколько — показываем выбранную; по умолчанию компанию,
  // где пользователь владелец, иначе первую доступную.
  const company = (selectedCompanyId ? companies.find((c) => c.id === selectedCompanyId) : undefined)
    ?? companies.find((c) => c.is_owner || c.role === 'owner' || c.user_id === user?.id)
    ?? companies[0] ?? null;
  const access = company ? companyAccess(company, user?.id) : null;
  const visibleSections = COMPANY_SECTIONS.filter((s) => !!access && sectionAllowed(s.key, access));
  const visibleKey = visibleSections.map((s) => s.key).join('|');

  useEffect(() => {
    // Потеряли доступ к разделу (смена компании, смена роли или прав) — в «Обзор».
    if (visibleSections.length > 0 && !visibleSections.some((s) => s.key === section)) {
      setSection('overview');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section, visibleKey]);

  if (loading) {
    return (
      <div className="ok-cw-loading">
        <div className="skeleton" style={{ height: 44, borderRadius: 14 }} />
        {[0, 1, 2].map((i) => <div key={i} className="ok-cw-panel skeleton" style={{ height: 140 }} />)}
      </div>
    );
  }

  if (!company || !access) {
    return <CompanyCreateForm onCreated={onReload} />;
  }

  const current = visibleSections.find((s) => s.key === section) ?? visibleSections[0] ?? COMPANY_SECTIONS[0];
  const activeKey = visibleSections.some((s) => s.key === section) ? section : current.key;
  const go = (key: CompanySectionKey) => {
    if (sectionAllowed(key, access)) setSection(key);
  };
  const selectCompany = (id: string) => {
    setSelectedCompanyId(id);
    setSection('overview');
  };

  return (
    <div className="ok-cw">
      <nav className="ok-cw-nav" aria-label="Разделы компании">
        {visibleSections.map((s) => (
          <button
            key={s.key}
            type="button"
            className={cn('ok-cw-nav-item', activeKey === s.key && 'active')}
            aria-current={activeKey === s.key ? 'page' : undefined}
            onClick={() => go(s.key)}
          >
            {s.label}
          </button>
        ))}
      </nav>

      <div className="ok-cw-main">
        <div className="ok-cw-head">
          <div>
            <p className="ok-eyebrow">
              Кабинет компании · {current.label}
              {!access.owner && <> · <span className="badge">Модератор</span></>}
            </p>
            <h2>{company.name}<VerifiedIcon company={company} /></h2>
            <p className="ok-muted" style={{ fontSize: 13 }}>{current.hint}</p>
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
            {companies.length > 1 && (
              <label className="ok-field" style={{ minWidth: 210 }}>
                <span>Компания</span>
                <select value={company.id} onChange={(e) => selectCompany(e.target.value)} aria-label="Выбор компании">
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} — {companyAccess(c, user?.id).owner ? 'владелец' : 'модератор'}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button type="button" className="btn btn-outline" disabled={!company.slug}
              onClick={() => navigate(`/company/${company.slug}`)}>
              Открыть магазин <ExternalLink size={14} />
            </button>
          </div>
        </div>

        {activeKey === 'overview' && (
          <CompanyOverview companyId={company.id} company={company} balance={balance} access={access} onGo={go} />
        )}
        {(activeKey === 'showcase' || activeKey === 'products' || activeKey === 'categories') && (
          <ShopTab companies={companies} loading={false} onReload={onReload} section={activeKey} companyId={company.id} />
        )}
        {activeKey === 'stories' && (
          <CompanyStoriesPanel companyId={company.id} company={company} onChanged={onReload} />
        )}
        {activeKey === 'posts' && <CompanyPostsPanel companyId={company.id} />}
        {activeKey === 'verification' && (
          <VerificationPanel company={company as unknown as Company} onChanged={onReload} />
        )}
        {activeKey === 'services' && <CompanyServicesPanel companyId={company.id} shopDomainsEnabled={shopDomainsEnabled} onReload={onReload} />}
        {activeKey === 'ai' && <CompanyAiBotPanel companyId={company.id} onReload={onReload} />}
        {activeKey === 'promo' && (
          <div className="ok-promo-tab">
            <ShopPromoTab promotions={promos} companies={companies} onChanged={onReload} />
          </div>
        )}
        {activeKey === 'reviews' && <CompanyReviewsPanel companyId={company.id} canRespond={access.reviews} />}
        {activeKey === 'analytics' && <CompanyAnalyticsPanel companyId={company.id} isOwner={access.owner} onGo={go} />}
        {activeKey === 'activity' && <CompanyActivityPanel companyId={company.id} />}
        {activeKey === 'members' && <CompanyMembersPanel companyId={company.id} onChanged={onReload} />}
        {activeKey === 'settings' && <CompanySettingsPanel company={company} onGo={go} />}
      </div>
    </div>
  );
}

function CompanyOverview({ companyId, company, balance, access, onGo }: {
  companyId: string;
  company: MyCompany;
  balance: number;
  access: CompanyAccess;
  onGo: (key: CompanySectionKey) => void;
}) {
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [products, setProducts] = useState<Listing[]>([]);
  const [totalProducts, setTotalProducts] = useState(0);
  const [subscribers, setSubscribers] = useState(0);
  const [orders, setOrders] = useState<CompanyServiceOrder[]>([]);
  const [reviews, setReviews] = useState<CompanyReview[]>([]);
  const [verification, setVerification] = useState<CompanyVerificationInfo | null>(null);
  const isOwner = access.owner;

  const load = useCallback(async () => {
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    const [fresh, legacy, subs, ord, rev, ver] = await Promise.allSettled([
      fetchCompanyProducts(companyId, { limit: 100 }),
      fetchCompanyListings(companyId),
      fetchCompanySubscriberCount(companyId),
      // Список услуг доступен только владельцу — модератору не шлём (403).
      isOwner ? getCompanyPaidServices(companyId) : Promise.resolve([] as CompanyServiceOrder[]),
      getReviews('company', companyId),
      fetchCompanyVerification(companyId),
    ]);
    if (cancelled) return;
    const freshList = fresh.status === 'fulfilled' ? fresh.value.listings : [];
    const legacyList = legacy.status === 'fulfilled' ? legacy.value : [];
    const merged = [...freshList, ...legacyList].filter(
      (item, index, arr) => arr.findIndex((x) => x.id === item.id) === index,
    );
    setProducts(merged);
    setTotalProducts(fresh.status === 'fulfilled' ? fresh.value.total : legacyList.length);
    if (subs.status === 'fulfilled') setSubscribers(subs.value);
    if (ord.status === 'fulfilled') setOrders(ord.value);
    if (rev.status === 'fulfilled') setReviews(rev.value);
    setVerification(ver.status === 'fulfilled' ? ver.value : null);
    setFailed(fresh.status === 'rejected' && legacy.status === 'rejected');
    setLoading(false);
    return () => { cancelled = true; };
  }, [companyId, isOwner]);

  useEffect(() => { void load(); }, [load]);

  if (loading) {
    return (
      <div className="ok-cw-loading">
        {[0, 1, 2].map((i) => <div key={i} className="ok-cw-panel skeleton" style={{ height: 120 }} />)}
      </div>
    );
  }

  if (failed) return <LoadError message="Не удалось загрузить данные магазина." onRetry={() => void load()} />;

  const views = products.reduce((sum, item) => sum + (Number(item.views_count) || 0), 0);
  const activeOrders = orders.filter((o) => o.status === 'active' && new Date(o.expires_at).getTime() > Date.now());
  const status = verification?.status ?? company.verification_status ?? 'none';
  const statusLabel = status === 'approved' ? 'Проверена' : status === 'pending' ? 'На проверке' : status === 'rejected' ? 'Отклонена' : 'Не отправлена';
  const notices: string[] = [];
  if (isOwner && status === 'pending') notices.push('Заявка на верификацию ожидает проверки администрации.');
  if (isOwner && status === 'rejected') notices.push('Верификация отклонена — отправьте заявку повторно.');
  activeOrders.forEach((o) => {
    const days = Math.ceil((new Date(o.expires_at).getTime() - Date.now()) / 86400000);
    if (days <= 3) notices.push(`Услуга «${o.name ?? 'Без названия'}» заканчивается через ${days} ${plural(days, 'день', 'дня', 'дней')}.`);
  });

  const metrics = [
    { label: 'Товары', value: String(totalProducts), icon: Package },
    { label: 'Просмотры', value: String(views), icon: Eye },
    { label: 'Подписчики', value: String(subscribers), icon: Users },
    { label: 'Отзывы', value: String(reviews.length), icon: Star },
    ...(isOwner ? [
      { label: 'Баланс', value: formatPrice(balance, 'RUB'), icon: Wallet },
      { label: 'Активные услуги', value: String(activeOrders.length), icon: Star },
    ] : []),
  ];

  const quickActions: { label: string; icon: typeof Plus; run: () => void }[] = [
    ...(access.products ? [{ label: 'Добавить товар', icon: Plus, run: () => navigate(`/create?company_id=${encodeURIComponent(companyId)}`) }] : []),
    ...(access.categories ? [{ label: 'Категории товаров', icon: Store, run: () => onGo('categories') }] : []),
    ...(access.stories ? [{ label: 'Шопсы и посты', icon: Eye, run: () => onGo('stories') }] : []),
    ...(access.reviews ? [{ label: 'Ответить на отзывы', icon: MessageSquare, run: () => onGo('reviews') }] : []),
    ...(isOwner ? [
      { label: 'Настроить витрину', icon: Store, run: () => onGo('showcase') },
      { label: 'Подать на проверку', icon: ShieldCheck, run: () => onGo('verification') },
      { label: 'Купить рекламу', icon: Megaphone, run: () => onGo('promo') },
    ] : []),
  ];

  return (
    <div className="ok-cw-stack">
      <CompanyPanel title={<>{company.name}<VerifiedIcon company={company} size={17} /></>}
        hint="Обзор вашего магазина за всё время.">
        <div className="ok-cw-metrics">
          {metrics.map((m) => (
            <div key={m.label} className="ok-cw-metric">
              <m.icon size={17} />
              <strong>{m.value}</strong>
              <span>{m.label}</span>
            </div>
          ))}
        </div>
      </CompanyPanel>

      {quickActions.length > 0 && (
        <CompanyPanel title="Быстрые действия" hint="Самое нужное — в один клик.">
          <div className="ok-cw-actions">
            {quickActions.map((a) => (
              <button key={a.label} type="button" className="btn btn-tonal" onClick={a.run}>
                <a.icon size={15} /> {a.label}
              </button>
            ))}
          </div>
        </CompanyPanel>
      )}

      <div className="ok-cw-grid">
        <CompanyPanel title="Последние товары" hint="Недавно добавленные позиции витрины."
          action={access.products
            ? <button type="button" className="ok-text-btn" onClick={() => onGo('products')}>Все товары <ChevronRight size={14} /></button>
            : undefined}>
          {products.length === 0 ? (
            <div className="ok-cw-empty">
              <Package size={22} />
              <p>Товаров пока нет</p>
              {access.products && (
                <button type="button" className="btn btn-primary" style={{ marginTop: 10 }}
                  onClick={() => navigate(`/create?company_id=${encodeURIComponent(companyId)}`)}>
                  <Plus size={15} /> Добавить товар
                </button>
              )}
            </div>
          ) : (
            <div className="ok-cw-mini-list">
              {products.slice(0, 5).map((l) => (
                <div key={l.id} className="ok-cw-mini-row">
                  <button type="button" className="ok-dash-thumb" onClick={() => navigate(`/product/${l.slug}`)} aria-label={l.title}>
                    {l.images?.[0] ? <img src={l.images[0]} alt="" /> : <Package size={16} />}
                  </button>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <button type="button" className="ok-dash-title" onClick={() => navigate(`/product/${l.slug}`)}>{l.title}</button>
                    <div className="ok-dash-meta">
                      <span className={cn('badge', getStatusColor(l.status))}>{getStatusLabel(l.status)}</span>
                      <span><Eye size={11} /> {l.views_count}</span>
                    </div>
                  </div>
                  <span className="ok-dash-price">{formatPrice(l.price, l.currency)}</span>
                </div>
              ))}
            </div>
          )}
        </CompanyPanel>

        <div className="ok-cw-stack">
          <CompanyPanel title="Заявки" hint="Статус проверки реквизитов компании."
            action={isOwner
              ? <button type="button" className="ok-text-btn" onClick={() => onGo('verification')}>Открыть <ChevronRight size={14} /></button>
              : undefined}>
            <div className="ok-cw-mini-row">
              <ShieldCheck size={18} />
              <div style={{ flex: 1 }}>
                <strong style={{ fontSize: 13.5 }}>Верификация компании</strong>
                <p className="ok-muted" style={{ fontSize: 12, marginTop: 3 }}>{statusLabel}</p>
              </div>
              <span className={cn('badge', status === 'approved' ? 'success' : status === 'pending' ? 'warning' : status === 'rejected' ? 'error' : '')}>{statusLabel}</span>
            </div>
          </CompanyPanel>

          <CompanyPanel title="Уведомления" hint="Важное по магазину и услугам.">
            {notices.length === 0 ? (
              <div className="ok-cw-empty ok-cw-empty--small">
                <Check size={20} />
                <p>Новых уведомлений нет</p>
              </div>
            ) : (
              <ul className="ok-cw-notices">
                {notices.map((n) => <li key={n}><AlertCircle size={14} /> {n}</li>)}
              </ul>
            )}
          </CompanyPanel>
        </div>
      </div>
    </div>
  );
}

type ServiceOrderWithSeo = CompanyServiceOrder & { seo_slug?: string | null };

const ANALYTICS_FIELDS: { key: string; label: string }[] = [
  { key: 'views', label: 'Просмотры' },
  { key: 'unique_views', label: 'Уникальные просмотры' },
  { key: 'clicks', label: 'Переходы' },
  { key: 'products_views', label: 'Просмотры товаров' },
];

function CompanyServicesPanel({ companyId, shopDomainsEnabled, onReload }: { companyId: string; shopDomainsEnabled: boolean; onReload: () => Promise<void> }) {
  const { refreshProfile } = useAuth();
  const [orders, setOrders] = useState<ServiceOrderWithSeo[]>([]);
  const [catalog, setCatalog] = useState<PaidService[]>([]);
  const [domainInfo, setDomainInfo] = useState<ShopDomainInfo>({ domain: null, request: null, status: 'none' });
  const [domainBusy, setDomainBusy] = useState(false);
  const [analytics, setAnalytics] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const applyDomainInfo = useCallback((mine: ShopDomainInfo, request: ShopDomainInfo) => {
    if (request.request || request.status !== 'none') {
      setDomainInfo({
        domain: mine.domain ?? request.domain,
        request: request.request ?? mine.request,
        status: request.request ? request.status : mine.status,
      });
    } else {
      setDomainInfo(mine);
    }
  }, []);

  const refreshDomain = useCallback(async () => {
    setDomainBusy(true);
    try {
      const [mine, request] = await Promise.all([
        getMyShopDomain(companyId),
        getShopDomainRequest(companyId),
      ]);
      applyDomainInfo(mine, request);
    } finally {
      setDomainBusy(false);
    }
  }, [companyId, applyDomainInfo]);

  const load = useCallback(async () => {
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    const results = await Promise.allSettled([
      getCompanyPaidServices(companyId),
      fetchServices('package'),
      getMyShopDomain(companyId),
      getShopDomainRequest(companyId),
      getCompanyAnalytics(companyId),
    ]);
    const [, services, dom, domRequest, stats] = results;
    let ord = results[0];
    // Панель грузится вместе с десятком других виджетов кабинета; при 429
    // повторяем один раз с небольшой паузой, чтобы раздел не показывал
    // «сервер недоступен» из-за временного лимита.
    if (ord.status === 'rejected') {
      await new Promise((resolve) => setTimeout(resolve, 800));
      if (cancelled) return;
      [ord] = await Promise.allSettled([getCompanyPaidServices(companyId)]);
    }
    if (cancelled) return;
    if (ord.status === 'fulfilled') setOrders(ord.value as ServiceOrderWithSeo[]);
    if (services.status === 'fulfilled') setCatalog(services.value);
    if (dom.status === 'fulfilled') {
      applyDomainInfo(dom.value, domRequest.status === 'fulfilled' ? domRequest.value : { domain: null, request: null, status: 'none' });
    }
    if (stats.status === 'fulfilled' && stats.value && typeof stats.value === 'object') {
      setAnalytics(stats.value as Record<string, unknown>);
    }
    setFailed(ord.status === 'rejected');
    setLoading(false);
    return () => { cancelled = true; };
  }, [companyId, applyDomainInfo]);

  useEffect(() => { void load(); }, [load]);

  // Заявка на модерации может быть одобрена в любой момент — обновляем статус.
  useEffect(() => {
    if (domainInfo.status !== 'pending') return;
    const timer = window.setInterval(() => { void refreshDomain(); }, 20000);
    return () => window.clearInterval(timer);
  }, [domainInfo.status, refreshDomain]);

  async function renew(order: ServiceOrderWithSeo) {
    const service = catalog.find((s) => s.id === order.service_id || s.code === order.code);
    if (!service) {
      // Легаси-услуга вне пакетов: новые поштучные услуги не продаются.
      toast.info('Продление этой услуги доступно только в составе пакета. Выберите пакет в тарифах.');
      navigate('/pricing?tab=company');
      return;
    }
    setBusyId(order.id);
    try {
      await buyCompanyService(service.id, companyId);
      toast.success('Пакет продлён');
      await refreshProfile();
      await load();
      await onReload();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось продлить пакет'));
    } finally {
      setBusyId(null);
    }
  }

  async function releaseDomain() {
    if (!window.confirm('Освободить поддомен магазина?')) return;
    try {
      await releaseShopDomain(companyId);
      toast.success('Поддомен освобождён');
      await load();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось освободить поддомен'));
    }
  }

  if (loading) return <div className="ok-cw-loading"><div className="ok-cw-panel skeleton" style={{ height: 180 }} /></div>;
  if (failed) return <LoadError message="Не удалось загрузить услуги компании." onRetry={() => void load()} />;

  const active = orders.filter((o) => o.status === 'active' && new Date(o.expires_at).getTime() > Date.now());
  const analyticsRows = ANALYTICS_FIELDS.filter((f) => analytics?.[f.key] != null);
  const domainRequest = domainInfo.request;
  const domainName = domainInfo.domain?.subdomain || domainRequest?.name || domainRequest?.subdomain || '';
  const domainActive = !!domainInfo.domain && domainInfo.status === 'approved';
  const domainDate = domainRequest?.reviewed_at || domainRequest?.updated_at || domainRequest?.created_at;
  const domainStatusLabel: Record<string, string> = {
    pending: 'На проверке', approved: 'Одобрен', rejected: 'Отклонён', none: 'Не подключён',
  };

  return (
    <div className="ok-cw-stack">
      <CompanyPanel title="Активные услуги" hint="Подписки и пакеты, оплаченные для магазина."
        action={<button type="button" className="ok-text-btn" onClick={() => navigate('/pricing?tab=company')}>Каталог тарифов <ChevronRight size={14} /></button>}>
        {active.length === 0 ? (
          <div className="ok-cw-empty">
            <Star size={22} />
            <p>Активных услуг нет</p>
            <button type="button" className="btn btn-outline" style={{ marginTop: 10 }} onClick={() => navigate('/pricing?tab=company')}>
              Посмотреть тарифы
            </button>
          </div>
        ) : (
          <div className="ok-shop-product-list">
            {active.map((o) => {
              const days = Math.max(0, Math.ceil((new Date(o.expires_at).getTime() - Date.now()) / 86400000));
              return (
                <div key={o.id} className="ok-service-row">
                  <div className={cn('ok-service-icon', days <= 3 && 'soon')}><Star size={18} /></div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <p style={{ fontSize: 13.5, fontWeight: 600 }}>{o.name ?? 'Услуга'}</p>
                    <p className="ok-muted" style={{ fontSize: 12, marginTop: 3 }}>
                      Действует до {formatExpiryDate(o.expires_at)}
                      {o.seo_slug ? <> · SEO-ссылка: {o.seo_slug}</> : null}
                    </p>
                  </div>
                  <div style={{ flexShrink: 0, textAlign: 'right' }}>
                    <p style={{ fontSize: 13, color: days <= 3 ? 'var(--error)' : 'var(--muted)' }}>
                      {days} {plural(days, 'день', 'дня', 'дней')}
                    </p>
                    <button type="button" className="btn btn-tonal" style={{ marginTop: 6 }}
                      disabled={busyId === o.id} onClick={() => void renew(o)}>
                      {busyId === o.id ? '…' : 'Продлить'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CompanyPanel>

      <div className="ok-cw-grid">
        {shopDomainsEnabled && (
        <CompanyPanel title="Поддомен магазина" hint="Персональный адрес витрины и статус заявки на подключение.">
          {!domainName && domainInfo.status === 'none' ? (
            <div className="ok-cw-empty ok-cw-empty--small">
              <Globe size={20} />
              <p>Поддомен не подключён</p>
              <button type="button" className="btn btn-outline" style={{ marginTop: 10 }} onClick={() => navigate('/pricing?tab=company')}>
                Оформить поддомен
              </button>
            </div>
          ) : (
            <div className="dmn-dashboard">
              <div className="dmn-dashboard-head">
                <span className={cn('dmn-badge', `dmn-badge--${domainInfo.status}`)}>
                  {domainStatusLabel[domainInfo.status] ?? domainInfo.status}
                </span>
                <button
                  type="button"
                  className="ok-text-btn"
                  disabled={domainBusy}
                  onClick={() => void refreshDomain()}
                >
                  <RefreshCw size={13} className={domainBusy ? 'animate-spin' : undefined} />
                  {domainBusy ? 'Проверяем…' : 'Обновить'}
                </button>
              </div>
              <div className="ok-cw-kv">
                <div>
                  <span>Поддомен</span>
                  <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {domainActive ? (
                      <a href={`https://${domainName}.okiok.ru`} target="_blank" rel="noopener noreferrer" className="ok-text-btn" style={{ fontWeight: 600 }}>
                        {domainName}.okiok.ru
                      </a>
                    ) : (
                      <span>{domainName}.okiok.ru</span>
                    )}
                    <CopyButton
                      value={`https://${domainName}.okiok.ru`}
                      label="Адрес магазина"
                      iconSize={14}
                      showToast
                      className="ok-icon-btn"
                    />
                  </strong>
                </div>
                <div><span>Режим</span><strong>{(domainInfo.domain?.mode ?? domainRequest?.mode) === 'buy' ? 'Покупка' : 'Аренда'}</strong></div>
                {domainActive && domainInfo.domain?.expires_at && (
                  <div><span>Действует до</span><strong>{formatExpiryDate(domainInfo.domain.expires_at)}</strong></div>
                )}
                {domainDate && (
                  <div>
                    <span>{domainInfo.status === 'rejected' ? 'Решение от' : 'Дата заявки'}</span>
                    <strong>{formatDateTime(domainDate)}</strong>
                  </div>
                )}
              </div>
              {domainInfo.status === 'rejected' && domainRequest?.reject_reason && (
                <p className="dmn-dashboard-reason">Причина отклонения: {domainRequest.reject_reason}</p>
              )}
              <div className="dmn-dashboard-actions">
                {domainInfo.status === 'rejected' && (
                  <button type="button" className="btn btn-primary" onClick={() => navigate('/pricing?tab=company')}>
                    Отправить повторно
                  </button>
                )}
                {domainActive && (
                  <button type="button" className="btn btn-outline" onClick={() => void releaseDomain()}>
                    Освободить
                  </button>
                )}
              </div>
            </div>
          )}
        </CompanyPanel>
        )}

        <CompanyPanel title="Аналитика" hint="Показатели витрины за выбранный период.">
          {analyticsRows.length === 0 ? (
            <div className="ok-cw-empty ok-cw-empty--small">
              <Eye size={20} />
              <p>Аналитика пока недоступна</p>
            </div>
          ) : (
            <div className="ok-cw-kv">
              {analyticsRows.map((f) => (
                <div key={f.key}><span>{f.label}</span><strong>{String(analytics?.[f.key])}</strong></div>
              ))}
            </div>
          )}
        </CompanyPanel>
      </div>
    </div>
  );
}

function CompanyReviewsPanel({ companyId, canRespond = true }: { companyId: string; canRespond?: boolean }) {
  const [reviews, setReviews] = useState<CompanyReview[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [reply, setReply] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    try {
      const data = await getReviews('company', companyId);
      if (!cancelled) setReviews(data);
    } catch {
      if (!cancelled) setFailed(true);
    } finally {
      if (!cancelled) setLoading(false);
    }
    return () => { cancelled = true; };
  }, [companyId]);

  useEffect(() => { void load(); }, [load]);

  async function respond(review: CompanyReview) {
    const text = (reply[review.id] ?? '').trim();
    if (!text) { toast.error('Введите текст ответа'); return; }
    setBusyId(review.id);
    try {
      await respondToReview(review.id, text);
      toast.success('Ответ опубликован');
      setReply((prev) => ({ ...prev, [review.id]: '' }));
      await load();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось отправить ответ'));
    } finally {
      setBusyId(null);
    }
  }

  if (loading) return <div className="ok-cw-loading"><div className="ok-cw-panel skeleton" style={{ height: 160 }} /></div>;
  if (failed) return <LoadError message="Не удалось загрузить отзывы." onRetry={() => void load()} />;

  return (
    <CompanyPanel title="Отзывы покупателей" hint="Отвечайте на отзывы прямо здесь.">
      {reviews.length === 0 ? (
        <div className="ok-cw-empty">
          <Star size={22} />
          <p>Отзывов пока нет</p>
          <p>Покупатели смогут оставить отзыв после покупки.</p>
        </div>
      ) : (
        <div className="ok-cw-stack">
          {reviews.map((r) => (
            <div key={r.id} className="ok-review-row">
              <div className="ok-review-head">
                <strong>{r.reviewer_name || 'Покупатель'}</strong>
                <Stars value={Number(r.rating)} size={12} />
                <time>{formatDate(r.created_at)}</time>
              </div>
              {r.title && <p style={{ marginTop: 8, fontWeight: 600, fontSize: 13.5 }}>{r.title}</p>}
              {r.comment && <p className="ok-muted" style={{ marginTop: 5, fontSize: 13.5, lineHeight: 1.6 }}>{r.comment}</p>}
              {r.response && (
                <div className="ok-cw-reply"><b>Ответ магазина:</b> {r.response}</div>
              )}
              {canRespond && (
                <div className="ok-cw-reply-form">
                  <input value={reply[r.id] ?? ''} placeholder="Ваш ответ покупателю"
                    onChange={(e) => setReply((prev) => ({ ...prev, [r.id]: e.target.value }))} />
                  <button type="button" className="btn btn-tonal" disabled={busyId === r.id}
                    onClick={() => void respond(r)}>
                    <Send size={14} /> {busyId === r.id ? '…' : 'Ответить'}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </CompanyPanel>
  );
}

function CompanySettingsPanel({ company, onGo }: {
  company: MyCompany;
  onGo: (key: CompanySectionKey) => void;
}) {
  const [full, setFull] = useState<Company | null>(null);

  useEffect(() => {
    if (!company.slug) return;
    let cancelled = false;
    fetchCompanyBySlug(company.slug).then((c) => { if (!cancelled) setFull(c); }).catch(() => {});
    return () => { cancelled = true; };
  }, [company.slug]);

  return (
    <div className="ok-cw-stack">
      <CompanyPanel title="О компании и контакты" hint="Данные видны покупателям на странице магазина."
        action={<button type="button" className="btn btn-tonal" onClick={() => onGo('showcase')}><Edit size={14} /> Редактировать</button>}>
        <div className="ok-cw-kv">
          <div><span>Название</span><strong>{full?.name ?? company.name}</strong></div>
          <div><span>Ссылка</span><strong>/{full?.slug ?? company.slug}</strong></div>
          <div><span>Телефон</span><strong>{full?.phone || 'Не указан'}</strong></div>
          <div><span>Email</span><strong>{full?.email || 'Не указан'}</strong></div>
          <div><span>Сайт</span><strong>{full?.website || 'Не указан'}</strong></div>
          <div><span>Адрес</span><strong>{full?.address || 'Не указан'}</strong></div>
          <div><span>Город</span><strong>{full?.city || 'Не указан'}</strong></div>
          <div style={{ gridColumn: '1 / -1' }}>
            <span>О компании</span>
            <strong>{full?.description || 'Описание не заполнено'}</strong>
          </div>
        </div>
      </CompanyPanel>

      <CompanyPanel title="Соцсети" hint="Ссылки, которые отображаются на витрине.">
        {full?.social_links?.length ? (
          <ul className="ok-verify-doc-list">
            {full.social_links.map((s, i) => {
              const href = safeExternalUrl(s.url);
              return (
                <li key={`${s.platform}-${i}`}>
                  <Globe size={14} />
                  {href ? <a href={href} target="_blank" rel="noreferrer">{s.platform} <ExternalLink size={11} /></a> : <span>{s.platform}</span>}
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="ok-cw-empty ok-cw-empty--small"><Link2 size={20} /><p>Соцсети не указаны</p></div>
        )}
      </CompanyPanel>

      <CompanyPanel title="Уведомления" hint="Какие события присылать на email и в приложение.">
        <div className="ok-cw-stack">
          <div className="ok-form-card"><NotificationSettingsPanel /></div>
          <div className="ok-form-card"><MaxNotificationSettingsPanel /></div>
        </div>
      </CompanyPanel>
    </div>
  );
}

// =================== Создание компании ===================
function CompanyCreateForm({ onCreated }: { onCreated: () => Promise<void> | void }) {
  const { profile, refreshProfile } = useAuth();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [website, setWebsite] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [description, setDescription] = useState('');
  const [hours, setHours] = useState<Record<string, string>>({});
  const [socialLinks, setSocialLinks] = useState<SocialLink[]>([]);
  const [logo, setLogo] = useState('');
  const [cover, setCover] = useState('');
  const [saving, setSaving] = useState(false);

  async function uploadImage(e: React.ChangeEvent<HTMLInputElement>, apply: (url: string) => void) {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    try {
      apply(await uploadFile(file));
      toast.success('Изображение загружено');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось загрузить изображение'));
    } finally {
      input.value = '';
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) { toast.error('Введите название компании'); return; }
    setSaving(true);
    try {
      await createCompany({
        name: name.trim(),
        slug: slugify(name),
        logo,
        cover_image: cover,
        description: description.trim(),
        phone: phone.trim(),
        email: email.trim(),
        website: website.trim(),
        address: address.trim(),
        city: city.trim(),
        working_hours: hours,
        social_links: socialLinks
          .filter((l) => l.url.trim())
          .map((l) => ({ platform: l.platform, url: l.url.trim() })),
      });
      toast.success('Компания отправлена на модерацию');
      if (profile?.role !== 'business') void refreshProfile();
      await onCreated();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось создать компанию'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="ok-form-card ok-shop-admin" onSubmit={(e) => void submit(e)}>
      <div className="ok-shop-admin-head">
        <div>
          <p className="ok-eyebrow">Новая компания</p>
          <h2>Создание компании</h2>
          <p className="ok-muted" style={{ fontSize: 13 }}>
            Заполните карточку магазина. После проверки администрацией витрина появится в каталоге,
            а в кабинете откроются товары, шопсы, сотрудники и услуги.
          </p>
        </div>
        <button type="submit" className="btn btn-primary" disabled={saving}>
          <Building2 size={15} /> {saving ? 'Отправляем…' : 'Создать компанию'}
        </button>
      </div>

      <div className="ok-shop-media">
        <label className="ok-shop-media-tile">
          {cover ? <img src={cover} alt="" /> : <span className="ok-shop-media-empty"><ImageIcon size={22} /> Обложка</span>}
          <input type="file" accept="image/*" hidden onChange={(e) => void uploadImage(e, setCover)} />
          <span className="ok-shop-media-label"><Upload size={13} /> Обложка</span>
        </label>
        <label className="ok-shop-media-tile logo">
          {logo ? <img src={logo} alt="" /> : <span className="ok-shop-media-empty"><Store size={22} /> Логотип</span>}
          <input type="file" accept="image/*" hidden onChange={(e) => void uploadImage(e, setLogo)} />
          <span className="ok-shop-media-label"><Upload size={13} /> Логотип</span>
        </label>
        <div className="ok-shop-media-hint">
          <strong>Оформление витрины</strong>
          <p>Обложка — широкое изображение в шапке, логотип — квадратный знак магазина. Их можно заменить позже в разделе «Витрина магазина».</p>
        </div>
      </div>

      <div className="ok-form-row">
        <label className="ok-field">
          <span>Название компании <span style={{ color: 'var(--error)' }}>*</span></span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Например, ТехноМир" required />
        </label>
        <label className="ok-field">
          Телефон
          <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+7 900 000-00-00" />
        </label>
        <label className="ok-field">
          Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="shop@example.com" />
        </label>
        <label className="ok-field">
          Сайт
          <input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://example.com" />
        </label>
        <label className="ok-field">
          Адрес
          <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Город, улица, дом" />
        </label>
        <label className="ok-field">
          Город магазина
          <input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Москва" />
        </label>
        <label className="ok-field" style={{ gridColumn: '1 / -1' }}>
          Описание
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4}
            placeholder="Расскажите покупателям о магазине" />
        </label>
      </div>

      <h3 className="ok-shop-subhead"><Clock size={16} /> График работы</h3>
      <div className="ok-shop-hours-edit">
        {SHOP_DAYS.map((day) => (
          <label key={day.key} className="ok-field">
            <span>{day.label}</span>
            <input value={hours[day.key] ?? ''}
              onChange={(e) => setHours((prev) => ({ ...prev, [day.key]: e.target.value }))}
              placeholder="09:00–18:00 или Выходной" />
          </label>
        ))}
      </div>

      <h3 className="ok-shop-subhead"><Link2 size={16} /> Соцсети</h3>
      <SocialLinksEditor links={socialLinks} onChange={setSocialLinks} />
    </form>
  );
}

// =================== Шопсы, посты, активность, аналитика, сотрудники ===================
function getVideoDuration(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.onloadedmetadata = () => {
      URL.revokeObjectURL(video.src);
      resolve(video.duration);
    };
    video.onerror = () => {
      URL.revokeObjectURL(video.src);
      reject(new Error('Не удалось прочитать видео'));
    };
    video.src = URL.createObjectURL(file);
  });
}

function CompanyStoriesPanel({ companyId, company, onChanged }: {
  companyId: string;
  company: MyCompany;
  onChanged: () => Promise<void> | void;
}) {
  const [stories, setStories] = useState<CompanyStory[]>([]);
  const [listings, setListings] = useState<Listing[]>([]);
  const [storyInfo, setStoryInfo] = useState<{ free_limit: number; free_used: number; free_remaining: number; price_after_free: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const [busyStoryId, setBusyStoryId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [storyUrl, setStoryUrl] = useState('');
  const [caption, setCaption] = useState('');
  const [duration, setDuration] = useState(24);
  const [listingId, setListingId] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    const [s, l, info] = await Promise.all([
      fetchCompanyStories(companyId),
      fetchCompanyListings(companyId).catch(() => [] as Listing[]),
      getStoryInfo().catch(() => null),
    ]);
    setStories(s);
    setListings(l);
    setStoryInfo(info);
    setLoading(false);
  }, [companyId]);

  useEffect(() => { void load(); }, [load]);

  const activeProducts = listings.filter((l) => l.status === 'active' || l.status === 'boosted');

  async function handleStoryUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    try {
      if (!file.type.startsWith('video/')) {
        toast.error('В файле должен быть видео-формат');
        return;
      }
      try {
        const seconds = await getVideoDuration(file);
        if (seconds > 180) {
          toast.error(`Видео слишком длинное: ${Math.round(seconds)} сек. Максимум 3 минуты (180 сек).`);
          return;
        }
      } catch {
        // Если браузер не смог прочитать длительность — пропускаем проверку.
      }
      setStoryUrl(await uploadFile(file));
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось загрузить видео'));
    } finally {
      input.value = '';
    }
  }

  async function publish() {
    if (!storyUrl) { toast.error('Загрузите видео'); return; }
    setPublishing(true);
    try {
      const expiresAt = new Date(Date.now() + duration * 60 * 60 * 1000).toISOString();
      const result = await createStory(companyId, {
        media_url: storyUrl,
        media_type: 'video',
        caption: caption.trim(),
        expires_at: expiresAt,
        listing_id: listingId || undefined,
        city: company.city || localStorage.getItem('selected_city') || '',
      });
      if (result.charged > 0) {
        toast.success(`Шопс добавлен. Списано ${result.charged} ₽`);
      } else {
        toast.success(`Шопс добавлен (бесплатно). Осталось ${result.free_remaining} бесплатных`);
      }
      setStoryUrl('');
      setCaption('');
      setListingId('');
      await load();
      await onChanged();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось опубликовать шопс'));
    } finally {
      setPublishing(false);
    }
  }

  async function toggleOutOfStock(s: CompanyStory, outOfStock: boolean) {
    if (busyStoryId) return;
    setBusyStoryId(s.id);
    setStories((prev) => prev.map((x) => (x.id === s.id ? { ...x, is_out_of_stock: outOfStock } : x)));
    try {
      await setCompanyShopOutOfStock(companyId, s.id, outOfStock);
      toast.success(outOfStock ? 'Товар помечен «Нет в наличии»' : 'Товар снова в наличии');
    } catch (err) {
      setStories((prev) => prev.map((x) => (x.id === s.id ? { ...x, is_out_of_stock: !outOfStock } : x)));
      toast.error(getErrorMessage(err, 'Не удалось изменить статус'));
    } finally {
      setBusyStoryId(null);
    }
  }

  async function confirmDelete() {
    if (!deleteId) return;
    setDeleting(true);
    try {
      await deleteStory(deleteId);
      setDeleteId(null);
      toast.success('Шопс удалён');
      await load();
      await onChanged();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось удалить шопс'));
    } finally {
      setDeleting(false);
    }
  }

  if (loading) {
    return <div className="ok-cw-loading"><div className="ok-cw-panel skeleton" style={{ height: 180 }} /></div>;
  }

  return (
    <div className="ok-cw-stack">
      <CompanyPanel title="Новый шопс" hint="Короткое видео до 3 минут. Шопс можно привязать к товару и отметить «Нет в наличии», когда товар закончится.">
        {storyInfo && (
          <p className="ok-muted" style={{ fontSize: 12.5, marginBottom: 12 }}>
            Бесплатных шопсов в этом месяце: {storyInfo.free_remaining} из {storyInfo.free_limit}
            {storyInfo.free_remaining === 0 && <> · далее {formatPrice(storyInfo.price_after_free, 'RUB')} за шопс</>}
          </p>
        )}

        <h3 className="ok-shop-subhead" style={{ marginTop: 0 }}><Package size={16} /> Товар для шопса</h3>
        {activeProducts.length === 0 ? (
          <p className="ok-muted" style={{ fontSize: 12.5, marginBottom: 12 }}>
            Нет активных товаров — шопс можно опубликовать и без привязки к товару.
          </p>
        ) : (
          <div className="ok-cw-pick-list" style={{ marginBottom: 14 }}>
            {activeProducts.map((l) => {
              const active = listingId === l.id;
              const img = Array.isArray(l.images) && l.images.length ? l.images[0] : null;
              return (
                <button key={l.id} type="button" onClick={() => setListingId(active ? '' : l.id)}
                  className={cn('ok-cw-pick', active && 'active')} aria-pressed={active}>
                  {img ? <img src={img} alt="" /> : <span className="ok-cw-pick-ph"><Package size={15} /></span>}
                  <span className="ok-cw-pick-text">
                    <strong>{l.title}</strong>
                    <small>{formatPrice(l.price, 'RUB')}</small>
                  </span>
                  {active && <Check size={15} />}
                </button>
              );
            })}
          </div>
        )}

        <div className="ok-form-row">
          <div className="ok-field">
            <span>Видео <span style={{ color: 'var(--error)' }}>*</span></span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div className="ok-shop-story-preview">
                {storyUrl
                  ? <video src={storyUrl} muted playsInline preload="metadata" />
                  : <Upload size={18} />}
              </div>
              <label className="btn btn-outline" style={{ cursor: 'pointer' }}>
                <Upload size={15} /> Загрузить видео
                <input type="file" accept="video/*,.mp4,.webm,.mov,.ogg" hidden onChange={(e) => void handleStoryUpload(e)} />
              </label>
            </div>
          </div>
          <label className="ok-field">
            Подпись
            <input value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="Необязательно" />
          </label>
          <label className="ok-field">
            Длительность
            <select value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
              <option value={6}>6 часов</option>
              <option value={12}>12 часов</option>
              <option value={24}>24 часа</option>
              <option value={48}>48 часов</option>
            </select>
          </label>
        </div>

        <div style={{ marginBottom: 10 }}>
          <button
            type="button"
            onClick={() => navigate('/rules')}
            style={{
              padding: 0,
              border: 0,
              background: 'none',
              cursor: 'pointer',
              fontSize: 12,
              color: 'var(--muted)',
              textDecoration: 'underline',
              textDecorationStyle: 'dotted',
              textUnderlineOffset: 2,
            }}
          >
            Правила размещения и видео-шопсов
          </button>
        </div>

        <div className="ok-form-actions">
          <button type="button" className="btn btn-primary" disabled={!storyUrl || publishing} onClick={() => void publish()}>
            <Plus size={15} /> {publishing ? 'Публикуем…' : 'Опубликовать'}
          </button>
        </div>
      </CompanyPanel>

      <CompanyPanel title={`Шопсы компании (${stories.length})`} hint="Активные ролики магазина и остатки привязанных товаров.">
        {stories.length === 0 ? (
          <div className="ok-cw-empty ok-cw-empty--small">
            <Play size={22} />
            <p>Шопсов пока нет</p>
          </div>
        ) : (
          <div className="ok-cw-stories-grid">
            {stories.map((s) => {
              const hoursLeft = Math.max(0, Math.round((new Date(s.expires_at).getTime() - Date.now()) / 3600000));
              return (
                <div key={s.id} className="ok-cw-story">
                  <div className="ok-cw-story-media">
                    {s.media_type === 'video'
                      ? <video src={s.media_url} muted playsInline preload="metadata" />
                      : <img src={s.media_url} alt="" />}
                    {s.is_out_of_stock && (
                      <span className="badge ok-cw-story-badge">Нет в наличии</span>
                    )}
                    <button type="button" className="ok-icon-action danger ok-cw-story-del"
                      title="Удалить шопс" aria-label="Удалить шопс" onClick={() => setDeleteId(s.id)}>
                      <Trash2 size={13} />
                    </button>
                  </div>
                  <div className="ok-cw-story-meta">
                    <span><Eye size={12} /> {s.views}</span>
                    <span>{hoursLeft} ч</span>
                  </div>
                  <label className="ok-cw-story-stock">
                    <input type="checkbox" checked={!!s.is_out_of_stock} disabled={busyStoryId === s.id}
                      onChange={(e) => void toggleOutOfStock(s, e.target.checked)} />
                    Нет в наличии
                  </label>
                </div>
              );
            })}
          </div>
        )}
      </CompanyPanel>

      <OkModal open={!!deleteId} onClose={() => setDeleteId(null)} title="Удалить шопс?">
        <p className="ok-muted" style={{ fontSize: 13.5, marginBottom: 16 }}>Шопс будет удалён навсегда.</p>
        <div className="ok-form-actions">
          <button type="button" onClick={() => setDeleteId(null)} className="btn btn-outline">Отмена</button>
          <button type="button" onClick={() => void confirmDelete()} disabled={deleting} className="btn btn-danger">
            {deleting ? 'Удаляем…' : 'Удалить'}
          </button>
        </div>
      </OkModal>
    </div>
  );
}

function CompanyPostsPanel({ companyId }: { companyId: string }) {
  const [posts, setPosts] = useState<CompanyPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setPosts(await fetchCompanyPosts(companyId));
    setLoading(false);
  }, [companyId]);

  useEffect(() => { void load(); }, [load]);

  async function handleImages(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const files = Array.from(input.files ?? []);
    if (files.length === 0) return;
    setUploading(true);
    try {
      const urls = await Promise.all(files.map((f) => uploadFile(f)));
      setImages((prev) => [...prev, ...urls]);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось загрузить изображения'));
    } finally {
      setUploading(false);
      input.value = '';
    }
  }

  function resetForm() {
    setEditingId(null);
    setTitle('');
    setContent('');
    setImages([]);
  }

  function startEdit(p: CompanyPost) {
    setEditingId(p.id);
    setTitle(p.title);
    setContent(p.content);
    setImages(p.media_urls || []);
  }

  async function save() {
    if (!content.trim()) { toast.error('Введите текст поста'); return; }
    setSaving(true);
    try {
      const payload = { title: title.trim() || 'Пост', content: content.trim(), media_urls: images };
      if (editingId) {
        await updatePost(companyId, editingId, payload);
        toast.success('Пост обновлён');
      } else {
        await createPost(companyId, payload);
        toast.success('Пост создан');
      }
      resetForm();
      await load();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось сохранить пост'));
    } finally {
      setSaving(false);
    }
  }

  async function togglePin(p: CompanyPost) {
    setBusyId(p.id);
    try {
      await togglePostPin(companyId, p.id);
      await load();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось изменить закрепление'));
    } finally {
      setBusyId(null);
    }
  }

  async function confirmDelete() {
    if (!deleteId) return;
    setDeleting(true);
    try {
      await deletePost(companyId, deleteId);
      if (editingId === deleteId) resetForm();
      setDeleteId(null);
      toast.success('Пост удалён');
      await load();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось удалить пост'));
    } finally {
      setDeleting(false);
    }
  }

  if (loading) {
    return <div className="ok-cw-loading"><div className="ok-cw-panel skeleton" style={{ height: 180 }} /></div>;
  }

  return (
    <div className="ok-cw-stack">
      <CompanyPanel title={editingId ? 'Редактировать пост' : 'Новый пост'} hint="Публикации видны покупателям на странице магазина.">
        <div className="ok-form-row">
          <label className="ok-field" style={{ gridColumn: '1 / -1' }}>
            Заголовок
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Заголовок поста" />
          </label>
          <label className="ok-field" style={{ gridColumn: '1 / -1' }}>
            Текст <span style={{ color: 'var(--error)' }}>*</span>
            <textarea value={content} onChange={(e) => setContent(e.target.value)} rows={4} placeholder="Текст публикации…" />
          </label>
        </div>

        <div className="ok-field" style={{ marginBottom: 6 }}>
          <span>Изображения</span>
          <div className="ok-cw-media-strip">
            {images.map((url, i) => (
              <div key={`${url}-${i}`} className="ok-cw-media-item">
                <img src={url} alt="" />
                <button type="button" aria-label="Удалить изображение" title="Удалить"
                  onClick={() => setImages((prev) => prev.filter((_, idx) => idx !== i))}>
                  <X size={12} />
                </button>
              </div>
            ))}
            <label className="ok-cw-media-add" title="Загрузить изображения">
              {uploading ? <RefreshCw size={18} className="ok-cw-spin" /> : <Upload size={18} />}
              <input type="file" accept="image/*" multiple hidden onChange={(e) => void handleImages(e)} />
            </label>
          </div>
        </div>

        <div className="ok-form-actions">
          {editingId && (
            <button type="button" className="btn btn-outline" onClick={resetForm}>Отмена</button>
          )}
          <button type="button" className="btn btn-primary" disabled={!content.trim() || saving || uploading} onClick={() => void save()}>
            <Send size={14} /> {saving ? 'Сохраняем…' : editingId ? 'Обновить' : 'Опубликовать'}
          </button>
        </div>
      </CompanyPanel>

      <CompanyPanel title={`Публикации (${posts.length})`} hint="Закреплённые посты показываются первыми.">
        {posts.length === 0 ? (
          <div className="ok-cw-empty ok-cw-empty--small">
            <Edit size={22} />
            <p>Пока нет публикаций</p>
          </div>
        ) : (
          <div className="ok-cw-list">
            {posts.map((p) => (
              <div key={p.id} className="ok-cw-row">
                {p.media_urls?.[0] && <img src={p.media_urls[0]} alt="" className="ok-cw-row-thumb" />}
                <div className="ok-cw-row-main">
                  <p className="ok-cw-row-title">
                    {p.is_pinned && <Pin size={13} style={{ color: 'var(--warning)' }} />}
                    <span className="ok-cw-row-clip">{p.title}</span>
                  </p>
                  <p className="ok-cw-row-sub ok-cw-row-clip" style={{ whiteSpace: 'pre-line' }}>{p.content}</p>
                  <p className="ok-cw-row-sub" style={{ marginTop: 4 }}>
                    <Eye size={11} style={{ verticalAlign: '-1px' }} /> {p.views} · {formatDate(p.created_at)}
                  </p>
                </div>
                <div className="ok-cw-post-actions">
                  <ActionBtn icon={<Pin size={14} />} title={p.is_pinned ? 'Открепить' : 'Закрепить'}
                    onClick={() => { if (busyId !== p.id) void togglePin(p); }} />
                  <ActionBtn icon={<Edit size={14} />} title="Редактировать" onClick={() => startEdit(p)} />
                  <ActionBtn icon={<Trash2 size={14} />} title="Удалить" danger onClick={() => setDeleteId(p.id)} />
                </div>
              </div>
            ))}
          </div>
        )}
      </CompanyPanel>

      <OkModal open={!!deleteId} onClose={() => setDeleteId(null)} title="Удалить пост?">
        <p className="ok-muted" style={{ fontSize: 13.5, marginBottom: 16 }}>Пост будет удалён навсегда.</p>
        <div className="ok-form-actions">
          <button type="button" onClick={() => setDeleteId(null)} className="btn btn-outline">Отмена</button>
          <button type="button" onClick={() => void confirmDelete()} disabled={deleting} className="btn btn-danger">
            {deleting ? 'Удаляем…' : 'Удалить'}
          </button>
        </div>
      </OkModal>
    </div>
  );
}

const ACTIVITY_ICONS: Record<CompanyActivityEvent['kind'], typeof Package> = {
  listing: Package,
  story: Play,
  post: Edit,
  subscriber: UserIcon,
  member: UserPlus,
};

function CompanyActivityPanel({ companyId }: { companyId: string }) {
  const [events, setEvents] = useState<CompanyActivityEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      setEvents(await fetchCompanyActivity(companyId));
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => { void load(); }, [load]);

  if (loading) {
    return <div className="ok-cw-loading"><div className="ok-cw-panel skeleton" style={{ height: 180 }} /></div>;
  }

  return (
    <CompanyPanel title="Активность" hint="Что происходило в компании: товары, шопсы, посты, подписчики и сотрудники.">
      {failed ? (
        <LoadError message="Не удалось загрузить ленту активности." onRetry={() => void load()} />
      ) : events.length === 0 ? (
        <div className="ok-cw-empty">
          <TrendingUp size={24} />
          <p>Пока нет активности</p>
        </div>
      ) : (
        <div className="ok-cw-timeline">
          {events.map((e) => {
            const Icon = ACTIVITY_ICONS[e.kind] ?? TrendingUp;
            return (
              <div key={`${e.kind}-${e.id}`} className="ok-cw-timeline-item">
                <span className="ok-cw-timeline-icon"><Icon size={15} /></span>
                <div className="ok-cw-row-main">
                  <p style={{ fontSize: 13.5, color: 'var(--text)' }}>
                    <strong>{e.author ?? 'Компания'}</strong>{' '}
                    <span className="ok-muted">
                      {e.kind === 'listing' && `добавил(а) товар «${e.title ?? ''}»`}
                      {e.kind === 'story' && `опубликовал(а) шопс${e.title ? ` «${e.title}»` : ''}`}
                      {e.kind === 'post' && `написал(а) пост «${e.title ?? ''}»`}
                      {e.kind === 'subscriber' && 'подписался на компанию'}
                      {e.kind === 'member' && 'вступил(а) в команду'}
                    </span>
                  </p>
                  <p className="ok-cw-row-sub">{formatDate(e.created_at)}</p>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </CompanyPanel>
  );
}

const ANALYTICS_PERIODS = [
  { key: 'week', label: 'Неделя' },
  { key: 'month', label: 'Месяц' },
  { key: 'quarter', label: 'Квартал' },
] as const;
type AnalyticsPeriod = typeof ANALYTICS_PERIODS[number]['key'];

interface CompanyAnalyticsData {
  totals?: {
    views?: number;
    contacts?: number;
    favorites?: number;
    messages?: number;
    conversion?: number | string;
  };
  daily?: { day?: string; date?: string; views?: number; views_count?: number }[];
  cities?: { city: string; cnt: number }[];
  listings_count?: number;
}

function CompanyAnalyticsPanel({ companyId, isOwner, onGo }: {
  companyId: string;
  isOwner: boolean;
  onGo: (key: CompanySectionKey) => void;
}) {
  const [base, setBase] = useState({ subscribers: 0, listings: 0, storyViews: 0, postViews: 0 });
  const [period, setPeriod] = useState<AnalyticsPeriod>('month');
  const [analytics, setAnalytics] = useState<CompanyAnalyticsData | null>(null);
  const [loadingAnalytics, setLoadingAnalytics] = useState(true);

  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([
      fetchCompanySubscriberCount(companyId),
      fetchCompanyListings(companyId),
      fetchCompanyStories(companyId),
      fetchCompanyPosts(companyId),
    ]).then(([subs, list, stories, posts]) => {
      if (cancelled) return;
      setBase({
        subscribers: subs.status === 'fulfilled' ? subs.value : 0,
        listings: list.status === 'fulfilled' ? list.value.length : 0,
        storyViews: stories.status === 'fulfilled' ? stories.value.reduce((sum, x) => sum + (x.views || 0), 0) : 0,
        postViews: posts.status === 'fulfilled' ? posts.value.reduce((sum, x) => sum + (x.views || 0), 0) : 0,
      });
    });
    return () => { cancelled = true; };
  }, [companyId]);

  useEffect(() => {
    let cancelled = false;
    setLoadingAnalytics(true);
    getCompanyAnalytics(companyId, period)
      .then((data) => {
        if (!cancelled) setAnalytics((data ?? null) as CompanyAnalyticsData | null);
      })
      .catch(() => {
        if (!cancelled) setAnalytics(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingAnalytics(false);
      });
    return () => { cancelled = true; };
  }, [companyId, period]);

  const totals = analytics?.totals;
  const daily = analytics?.daily ?? [];
  const cities = analytics?.cities ?? [];
  const maxDaily = Math.max(...daily.map((d) => Number(d.views ?? d.views_count ?? 0)), 1);

  return (
    <div className="ok-cw-stack">
      <CompanyPanel title="Основные показатели" hint="За всё время работы магазина.">
        <div className="ok-cw-metrics ok-cw-metrics--4">
          <div className="ok-cw-metric"><Users size={17} /><strong>{base.subscribers}</strong><span>Подписчики</span></div>
          <div className="ok-cw-metric"><Package size={17} /><strong>{base.listings}</strong><span>Объявления</span></div>
          <div className="ok-cw-metric"><Eye size={17} /><strong>{base.storyViews}</strong><span>Просмотры шопсов</span></div>
          <div className="ok-cw-metric"><Eye size={17} /><strong>{base.postViews}</strong><span>Просмотры постов</span></div>
        </div>
      </CompanyPanel>

      <CompanyPanel
        title="Аналитика за период"
        hint="Просмотры, контакты, избранное, сообщения и конверсия."
        action={
          <div className="ok-cw-periods" role="tablist" aria-label="Период аналитики">
            {ANALYTICS_PERIODS.map((p) => (
              <button key={p.key} type="button" role="tab" aria-selected={period === p.key}
                className={cn(period === p.key && 'active')} onClick={() => setPeriod(p.key)}>
                {p.label}
              </button>
            ))}
          </div>
        }
      >
        {loadingAnalytics ? (
          <div className="ok-cw-loading">
            <div className="skeleton" style={{ height: 72, borderRadius: 12 }} />
          </div>
        ) : !totals ? (
          <div className="ok-cw-empty">
            <BarChart3 size={24} />
            <p>Аналитика не подключена</p>
            <p>
              {isOwner
                ? 'Подключите услугу «Аналитика» в разделе «Услуги и подписки» — здесь появятся просмотры, контакты, избранное, сообщения и конверсия.'
                : 'Услуга «Аналитика» не подключена. Попросите владельца компании подключить её в разделе «Услуги и подписки».'}
            </p>
            {isOwner && (
              <button type="button" className="btn btn-primary" style={{ marginTop: 8 }} onClick={() => onGo('services')}>
                Перейти к услугам
              </button>
            )}
          </div>
        ) : (
          <div className="ok-cw-stack">
            <div className="ok-cw-metrics ok-cw-metrics--5">
              <div className="ok-cw-metric"><Eye size={17} /><strong>{totals.views ?? 0}</strong><span>Просмотры</span></div>
              <div className="ok-cw-metric"><UserIcon size={17} /><strong>{totals.contacts ?? 0}</strong><span>Контакты</span></div>
              <div className="ok-cw-metric"><Crown size={17} /><strong>{totals.favorites ?? 0}</strong><span>Избранное</span></div>
              <div className="ok-cw-metric"><MessageSquare size={17} /><strong>{totals.messages ?? 0}</strong><span>Сообщения</span></div>
              <div className="ok-cw-metric"><TrendingUp size={17} /><strong>{Number(totals.conversion ?? 0).toFixed(1)}%</strong><span>Конверсия</span></div>
            </div>

            {daily.length > 0 && (
              <div>
                <h4 style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>Просмотры по дням</h4>
                <div className="ok-cw-chart">
                  {daily.slice(-14).map((d, i) => {
                    const views = Number(d.views ?? d.views_count ?? 0);
                    const pct = Math.round((views / maxDaily) * 100);
                    const day = String(d.day ?? d.date ?? '');
                    return (
                      <div key={`${day}-${i}`} className="ok-cw-chart-row">
                        <span>{day.slice(5, 10)}</span>
                        <div className="ok-cw-chart-bar"><span style={{ width: `${pct}%` }} /></div>
                        <strong>{views}</strong>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {cities.length > 0 && (
              <div>
                <h4 style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>Города</h4>
                <div className="ok-cw-chips">
                  {cities.map((c) => (
                    <span key={c.city} className="ok-cw-chip">{c.city} <b>{c.cnt}</b></span>
                  ))}
                </div>
              </div>
            )}

            <p className="ok-muted" style={{ fontSize: 12 }}>Объявлений в выборке: {analytics?.listings_count ?? 0}</p>
          </div>
        )}
      </CompanyPanel>
    </div>
  );
}

type MemberFlagKey = 'can_manage_products' | 'can_manage_listings' | 'can_manage_stories' | 'can_respond_reviews';

// Флаг can_manage_orders хранится в БД для совместимости, но раздела заказов
// магазина в продукте нет — в интерфейсе его не показываем.
const MEMBER_PERMS: { key: MemberFlagKey; label: string }[] = [
  { key: 'can_manage_listings', label: 'Товары и объявления' },
  { key: 'can_manage_products', label: 'Категории витрины' },
  { key: 'can_manage_stories', label: 'Шопсы и посты' },
  { key: 'can_respond_reviews', label: 'Ответы на отзывы' },
];

function CompanyMembersPanel({ companyId, onChanged }: {
  companyId: string;
  onChanged: () => Promise<void> | void;
}) {
  const { user } = useAuth();
  const [members, setMembers] = useState<CompanyMember[]>([]);
  const [invites, setInvites] = useState<CompanyInvite[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'owner' | 'moderator'>('moderator');
  const [lastInviteLink, setLastInviteLink] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const [m, inv] = await Promise.all([
        getCompanyMembers(companyId),
        getCompanyInvites(companyId),
      ]);
      setMembers(m);
      setInvites(inv);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => { void load(); }, [load]);

  const inviteLinkFor = (code: string) => `${window.location.origin}/company/${companyId}/join/${code}`;

  async function createInvite(e: React.FormEvent) {
    e.preventDefault();
    const mail = email.trim();
    if (!mail) { toast.error('Укажите email'); return; }
    setBusyKey('invite');
    try {
      const res = await inviteCompanyMember(companyId, mail, role);
      const full = window.location.origin + res.link;
      setLastInviteLink(full);
      try { await navigator.clipboard.writeText(full); } catch { /* можно скопировать вручную */ }
      toast.success('Приглашение создано — ссылка действительна 7 дней');
      setEmail('');
      setRole('moderator');
      try {
        setInvites(await getCompanyInvites(companyId));
      } catch {
        // Список приглашений обновится при следующем открытии раздела.
      }
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось создать приглашение'));
    } finally {
      setBusyKey(null);
    }
  }

  async function revokeInvite(inv: CompanyInvite) {
    if (!window.confirm('Отозвать приглашение?')) return;
    setBusyKey(`revoke:${inv.id}`);
    try {
      await revokeCompanyInvite(companyId, inv.id);
      setInvites((prev) => prev.filter((x) => x.id !== inv.id));
      toast.success('Приглашение отозвано');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось отозвать приглашение'));
    } finally {
      setBusyKey(null);
    }
  }

  async function togglePerm(m: CompanyMember, key: MemberFlagKey, value: boolean) {
    setBusyKey(`perm:${m.id}:${key}`);
    try {
      const payload: Partial<CompanyMember> = {};
      payload[key] = value;
      const updated = await updateCompanyMember(companyId, m.id, payload);
      setMembers((prev) => prev.map((x) => (x.id === m.id ? { ...x, ...updated } : x)));
      toast.success('Права обновлены');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось обновить права'));
    } finally {
      setBusyKey(null);
    }
  }

  async function transferOwner(m: CompanyMember) {
    const label = m.name || m.email || 'сотруднику';
    if (!window.confirm(
      `Сделать ${label} владельцем компании? Вы станете модератором и потеряете доступ к витрине, услугам и сотрудникам.`
    )) return;
    setBusyKey(`transfer:${m.id}`);
    try {
      await addCompanyMember(companyId, { user_id: m.user_id, role: 'owner', transfer_ownership: true });
      toast.success('Права владельца переданы');
      await load();
      await onChanged();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось передать владение'));
    } finally {
      setBusyKey(null);
    }
  }

  async function removeMember(m: CompanyMember) {
    if (!window.confirm(`Удалить участника ${m.name || m.email || ''}?`)) return;
    setBusyKey(`remove:${m.id}`);
    try {
      await removeCompanyMember(companyId, m.id);
      setMembers((prev) => prev.filter((x) => x.id !== m.id));
      toast.success('Участник удалён');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось удалить участника'));
    } finally {
      setBusyKey(null);
    }
  }

  if (loading) {
    return <div className="ok-cw-loading"><div className="ok-cw-panel skeleton" style={{ height: 180 }} /></div>;
  }

  if (failed) {
    return <LoadError message="Не удалось загрузить сотрудников компании." onRetry={() => void load()} />;
  }

  return (
    <div className="ok-cw-stack">
      <CompanyPanel title="Пригласить сотрудника"
        hint="Приглашение создаётся для зарегистрированного пользователя OkiOk. Письмо не отправляется — скопируйте ссылку и передайте её сотруднику. Ссылка действует 7 дней.">
        <form onSubmit={(e) => void createInvite(e)}>
          <div className="ok-form-row">
            <label className="ok-field">
              <span>Email сотрудника <span style={{ color: 'var(--error)' }}>*</span></span>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)}
                placeholder="user@example.com" required autoComplete="off" />
            </label>
            <label className="ok-field">
              Роль
              <select value={role} onChange={(e) => setRole(e.target.value === 'owner' ? 'owner' : 'moderator')}>
                <option value="moderator">Модератор</option>
                <option value="owner">Владелец (передача компании)</option>
              </select>
            </label>
          </div>
          {role === 'owner' && (
            <p className="ok-muted" style={{ fontSize: 12.5, marginBottom: 12 }}>
              После вступления приглашённого вы станете модератором и потеряете доступ к витрине, услугам и сотрудникам.
            </p>
          )}
          <div className="ok-form-actions" style={{ marginTop: 4 }}>
            <button type="submit" className="btn btn-primary" disabled={busyKey === 'invite'}>
              <UserPlus size={15} /> {busyKey === 'invite' ? 'Создаём…' : 'Создать приглашение'}
            </button>
          </div>
          {lastInviteLink && (
            <div className="ok-cw-invite-link">
              <input readOnly value={lastInviteLink} aria-label="Ссылка приглашения"
                onFocus={(e) => e.currentTarget.select()} />
              <CopyButton value={lastInviteLink} label="Ссылка приглашения"
                className="btn btn-outline" showToast successText="Ссылка скопирована">
                Копировать
              </CopyButton>
            </div>
          )}
        </form>
      </CompanyPanel>

      <CompanyPanel title={`Участники компании (${members.length})`} hint="Владелец может всё. Модератору доступны только отмеченные разделы.">
        {members.length === 0 ? (
          <div className="ok-cw-empty ok-cw-empty--small"><Users size={22} /><p>Нет участников</p></div>
        ) : (
          <div className="ok-cw-list">
            {members.map((m) => {
              const isSelf = !!user && m.user_id === user.id;
              return (
                <div key={m.id} className="ok-cw-row ok-cw-row--col">
                  <div className="ok-cw-row-top">
                    <span className="ok-cw-avatar">{(m.name || m.email || '?').trim().charAt(0).toUpperCase()}</span>
                    <div className="ok-cw-row-main">
                      <p className="ok-cw-row-title">
                        {m.name || 'Без имени'}
                        {m.role === 'owner' && <Crown size={14} style={{ color: 'var(--warning)' }} />}
                        {isSelf && <span className="ok-muted" style={{ fontWeight: 400, fontSize: 12 }}>· это вы</span>}
                      </p>
                      <p className="ok-cw-row-sub">{m.email}</p>
                    </div>
                    <div className="ok-cw-row-actions">
                      <span className="badge">{m.role === 'owner' ? 'Владелец' : 'Модератор'}</span>
                      {m.role === 'moderator' && (
                        <>
                          <button type="button" className="btn btn-outline"
                            disabled={busyKey === `transfer:${m.id}`}
                            onClick={() => void transferOwner(m)}>
                            <Crown size={14} /> {busyKey === `transfer:${m.id}` ? 'Передаём…' : 'Сделать владельцем'}
                          </button>
                          <button type="button" className="ok-icon-action danger" title="Удалить участника" aria-label="Удалить участника"
                            disabled={busyKey === `remove:${m.id}`} onClick={() => void removeMember(m)}>
                            <Trash2 size={15} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  {m.role === 'moderator' && (
                    <div className="ok-cw-perms">
                      {MEMBER_PERMS.map((p) => (
                        <label key={p.key} className="ok-cw-perm">
                          <input type="checkbox" checked={!!m[p.key]} disabled={busyKey === `perm:${m.id}:${p.key}`}
                            onChange={(e) => void togglePerm(m, p.key, e.target.checked)} />
                          {p.label}
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CompanyPanel>

      <CompanyPanel title={`Приглашения (${invites.length})`} hint="Ссылки для вступления. Пока приглашение не принято, его можно скопировать или отозвать.">
        {invites.length === 0 ? (
          <div className="ok-cw-empty ok-cw-empty--small"><UserPlus size={22} /><p>Приглашений нет</p></div>
        ) : (
          <div className="ok-cw-list">
            {invites.map((inv) => {
              const expired = !inv.used_at && new Date(inv.expires_at).getTime() <= Date.now();
              const active = !inv.used_at && !expired;
              const link = inviteLinkFor(inv.code);
              return (
                <div key={inv.id} className="ok-cw-row">
                  <div className="ok-cw-row-main">
                    <p className="ok-cw-row-title">{inv.user_name || inv.user_email || inv.email}</p>
                    <p className="ok-cw-row-sub">
                      {inv.role === 'owner' ? 'Владелец' : 'Модератор'} ·{' '}
                      {inv.used_at
                        ? 'Принято'
                        : expired
                          ? 'Истекло'
                          : `До ${new Date(inv.expires_at).toLocaleDateString('ru-RU')}`}
                    </p>
                  </div>
                  {active && (
                    <div className="ok-cw-row-actions">
                      <CopyButton value={link} label="Ссылка приглашения" className="btn btn-outline"
                        showToast successText="Ссылка скопирована">
                        Копировать ссылку
                      </CopyButton>
                      <button type="button" className="ok-icon-action danger" title="Отозвать приглашение"
                        aria-label="Отозвать приглашение" disabled={busyKey === `revoke:${inv.id}`}
                        onClick={() => void revokeInvite(inv)}>
                        <Trash2 size={15} />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CompanyPanel>
    </div>
  );
}
