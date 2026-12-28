import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Star, Phone, Mail, Globe, MapPin, Clock, BadgeCheck, Users,
  Store, Eye, Heart, MessageSquare, ExternalLink, Gavel, Tag,
  MessageCircle, Send, Instagram, Youtube, Facebook, Search, X,
  Grid2X2, ChevronRight, Megaphone, Package, Pencil, Trash2,
} from 'lucide-react';
import { CopyButton } from '@/components/ui/CopyButton';
import { AppLayout } from '@/components/AppLayout';
import { MapEmbed } from '@/components/MapEmbed';
import { Breadcrumbs } from '@/components/Breadcrumbs';
import { ListingCard, ListingCardSkeleton } from '@/components/ListingCard';
import { ReviewsSection } from '@/components/ReviewsSection';
import { useSEO } from '@/lib/seo';
import { Modal } from '@/components/Modal';
import { toast } from '@/components/Toast';
import { AnimatedNumber } from '@/components/ui/AnimatedNumber';
import { navigate, redirectToAuthCurrent } from '@/lib/router';
import { useAuth } from '@/lib/auth';
import {
  fetchCompanyBySlug, fetchCompanyListings, fetchCompanyStories,
  fetchCompanyPosts, fetchCompanySubscriberCount, isSubscribed,
  toggleSubscribe, findOrCreateConversation,
  fetchListingsForCompanyBoost, fetchCompanyCategories,
  fetchCompanyProducts, fetchCompanyShopInfo,
  fetchMyCompanies,
  updateCompany, deleteCompany,
} from '@/lib/api';
import type {
  Company, Listing, CompanyStory, CompanyPost, SiteSettings, Category,
  SocialLink, CompanyCategory, CompanyShopInfo, MyCompany,
} from '@/lib/types';
import { cn } from '@/lib/utils';
import { safeExternalUrl } from '@/lib/url';
import { VerifiedIcon } from '@/components/VerifiedIcon';
import { ReportButton } from '@/components/ReportButton';

interface CompanyProfilePageProps {
  slug: string;
  settings: SiteSettings | null;
  categories: Category[];
  onSearch: (q: string, c: string) => void;
}

type ProfileTab = 'listings' | 'categories' | 'about' | 'contacts' | 'reviews';
type ProductSort = 'new' | 'price_asc' | 'price_desc' | 'popular';

const DAYS: Record<string, string> = {
  mon: 'Пн', tue: 'Вт', wed: 'Ср', thu: 'Чт', fri: 'Пт', sat: 'Сб', sun: 'Вс',
};

const SOCIAL_ICONS: Record<string, typeof Globe> = {
  vk: MessageCircle, telegram: Send, instagram: Instagram, youtube: Youtube, facebook: Facebook,
};

const SORTS: { value: ProductSort; label: string }[] = [
  { value: 'new', label: 'Сначала новые' },
  { value: 'price_asc', label: 'Сначала дешёвые' },
  { value: 'price_desc', label: 'Сначала дорогие' },
  { value: 'popular', label: 'По популярности' },
];

/** Локальная сортировка — работает и когда новый API товаров ещё недоступен. */
function sortListings(items: Listing[], sort: ProductSort): Listing[] {
  const list = [...items];
  switch (sort) {
    case 'price_asc': return list.sort((a, b) => Number(a.price) - Number(b.price));
    case 'price_desc': return list.sort((a, b) => Number(b.price) - Number(a.price));
    case 'popular': return list.sort((a, b) => (b.views_count ?? 0) - (a.views_count ?? 0));
    default: return list.sort((a, b) =>
      new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }
}

function pluralGoods(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return 'товар';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'товара';
  return 'товаров';
}

/**
 * Витрина магазина: широкий hero, метрики, действия, табы и товары
 * с поиском, категориями магазина и сортировкой. Новые роуты миграции 102
 * необязательны: при их отсутствии используется старый список объявлений
 * компании, а внутренние категории просто не показываются.
 */
export function CompanyProfilePage({ slug, settings, categories, onSearch }: CompanyProfilePageProps) {
  const { user } = useAuth();
  const [myCompany, setMyCompany] = useState<MyCompany | null>(null);
  const [company, setCompany] = useState<Company | null>(null);
  const [shopInfo, setShopInfo] = useState<CompanyShopInfo>({});
  const [listings, setListings] = useState<Listing[]>([]);
  const [products, setProducts] = useState<Listing[]>([]);
  const [shopCategories, setShopCategories] = useState<CompanyCategory[]>([]);
  const [stories, setStories] = useState<CompanyStory[]>([]);
  const [posts, setPosts] = useState<CompanyPost[]>([]);
  const [subscriberCount, setSubscriberCount] = useState(0);
  const [subscribed, setSubscribed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<ProfileTab>('listings');
  const [auctions, setAuctions] = useState<Listing[]>([]);
  const [activePromos, setActivePromos] = useState<Listing[]>([]);

  // Редактирование/удаление магазина прямо со страницы витрины.
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editWebsite, setEditWebsite] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [savingShop, setSavingShop] = useState(false);
  const [deletingShop, setDeletingShop] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');

  const [query, setQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState('');
  const [sort, setSort] = useState<ProductSort>('new');
  const [productsLoading, setProductsLoading] = useState(true);
  const [totalProducts, setTotalProducts] = useState(0);

  useSEO({
    title: company
      ? `${company.name} — ${settings?.site_name ?? 'Объявления'}`
      : !loading
        ? `Магазин не найден — ${settings?.site_name ?? 'OkiOk'}`
        : `${settings?.site_name ?? 'OkiOk'} — доска объявлений`,
    description: company?.description?.slice(0, 160) ?? 'Витрина магазина',
    // Несуществующий профиль не должен попадать в индекс.
    noindex: !loading && !company,
  });

  const load = useCallback(async () => {
    try {
      const c = await fetchCompanyBySlug(slug);
      if (!c) { setLoading(false); return; }
      setCompany(c);
      // Второстепенные блоки не должны ронять страницу магазина: одиночный
      // 429/сетевой сбой одного запроса оставляет витрину на месте.
      const [l, s, p, count, cats, shop] = await Promise.all([
        fetchCompanyListings(c.id).catch(() => []),
        fetchCompanyStories(c.id).catch(() => []),
        fetchCompanyPosts(c.id).catch(() => []),
        fetchCompanySubscriberCount(c.id).catch(() => 0),
        fetchCompanyCategories(c.id).catch(() => []),
        fetchCompanyShopInfo(c.id).catch(() => ({})),
      ]);
      setListings(l);
      setAuctions(l.filter((x) => x.type === 'auction'));
      setStories(s);
      setPosts(p);
      setSubscriberCount(count);
      setShopCategories(cats);
      setShopInfo(shop);
      const boost = await fetchListingsForCompanyBoost(c.id).catch(() => []);
      setActivePromos(boost);
      if (user) {
        const [isSub, mine] = await Promise.all([
          isSubscribed(c.id).catch(() => false),
          fetchMyCompanies().catch(() => [] as MyCompany[]),
        ]);
        setSubscribed(isSub);
        setMyCompany(mine.find((m) => m.id === c.id) ?? null);
      } else {
        setMyCompany(null);
      }
    } catch {
      // Не удалось загрузить саму компанию — это уже 404/ошибка.
      setCompany(null);
    }
    setLoading(false);
  }, [slug, user]);

  useEffect(() => { load(); }, [load]);

  // Товары витрины: новый API с дебаунсом. Если роут миграции 102 ещё не
  // существует — фильтруем локально список из /listings/company/:id.
  useEffect(() => {
    if (!company) return;
    let cancelled = false;
    setProductsLoading(true);
    const timer = window.setTimeout(async () => {
      const { listings: fromApi, total } = await fetchCompanyProducts(company.id, {
        category: activeCategory || undefined,
        search: query.trim() || undefined,
        sort,
      });
      if (cancelled) return;
      let result = fromApi;
      if (!result.length && shopCategories.length === 0) {
        const q = query.trim().toLowerCase();
        let local = [...listings];
        if (q) {
          local = local.filter((l) =>
            l.title.toLowerCase().includes(q) ||
            (l.description ?? '').toLowerCase().includes(q));
        }
        if (activeCategory) {
          local = local.filter((l) =>
            l.company_category_id === activeCategory || l.company_category?.id === activeCategory);
        }
        result = local;
      }
      // Счётчик в hero не должен зависеть от активного поиска/категории.
      if (!query && !activeCategory) setTotalProducts(total || result.length);
      setProducts(sortListings(result, sort));
      setProductsLoading(false);
    }, 240);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [company, listings, shopCategories.length, activeCategory, query, sort]);

  async function handleSubscribe() {
    if (!user || !company) { redirectToAuthCurrent(); return; }
    const newState = !subscribed;
    setSubscribed(newState);
    setSubscriberCount(newState ? subscriberCount + 1 : subscriberCount - 1);
    await toggleSubscribe(company.id, newState);
  }

  async function openChatWithCompany() {
    if (!user || !company) { redirectToAuthCurrent(); return; }
    // Диалог с компанией требует listing_id. Используем первое активное
    // объявление компании для создания/открытия чата с продавцом.
    const listingId = listings[0]?.id;
    if (!listingId) {
      navigate('/messages');
      return;
    }
    try {
      const conversation = await findOrCreateConversation(listingId, company.user_id);
      navigate(`/messages/${conversation.id}`);
    } catch {
      navigate('/messages');
    }
  }

  function openStory(idx: number) {
    const id = stories[idx]?.id;
    if (id) navigate(`/shops?story=${encodeURIComponent(id)}`);
  }

  function openShopEdit() {
    if (!view) return;
    setEditName(view.name ?? '');
    setEditDescription(view.description ?? '');
    setEditPhone(view.phone ?? '');
    setEditEmail(view.email ?? '');
    setEditWebsite(view.website ?? '');
    setEditAddress(view.address ?? '');
    setEditOpen(true);
  }

  async function saveShopEdit() {
    if (!company) return;
    if (!editName.trim()) {
      toast.error('Введите название магазина');
      return;
    }
    setSavingShop(true);
    try {
      const updated = await updateCompany(company.id, {
        name: editName.trim(),
        description: editDescription.trim(),
        phone: editPhone.trim(),
        email: editEmail.trim(),
        website: editWebsite.trim(),
        address: editAddress.trim(),
      });
      setCompany(updated);
      setEditOpen(false);
      toast.success('Магазин обновлён');
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : 'Не удалось сохранить магазин');
    } finally {
      setSavingShop(false);
    }
  }

  async function confirmShopDelete() {
    if (!company) return;
    setDeletingShop(true);
    try {
      await deleteCompany(company.id);
      toast.success('Магазин удалён');
      navigate('/stores');
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : 'Не удалось удалить магазин');
      setDeletingShop(false);
    }
  }

  // Копирование контактов вынесено в <CopyButton />.

  // Данные /shop являются дополнением к профилю: null-поля уже отфильтрованы
  // на уровне API и не затирают поля компании.
  const view = useMemo<Company | null>(
    () => company ? { ...company, ...shopInfo } as Company : null,
    [company, shopInfo],
  );

  if (loading) {
    return (
      <AppLayout settings={settings} categories={categories} onSearch={onSearch}>
        <div className="ok-shop-hero skeleton" style={{ marginTop: 22, minHeight: 240 }} />
        <div className="ok-shop-metrics" style={{ marginTop: 14 }}>
          {[0, 1, 2, 3].map((i) => <div key={i} className="ok-shop-metric skeleton" style={{ height: 76 }} />)}
        </div>
        <div className="ok-listing-grid" style={{ marginTop: 24 }}>
          {Array.from({ length: 6 }).map((_, i) => <ListingCardSkeleton key={i} />)}
        </div>
      </AppLayout>
    );
  }

  if (!company || !view) {
    return (
      <AppLayout settings={settings} categories={categories} onSearch={onSearch}>
        <div className="ok-empty-state">
          <Store size={42} />
          <h3>Магазин не найден</h3>
          <p>Возможно, витрина была удалена или скрыта.</p>
          <button type="button" className="btn btn-primary" onClick={() => navigate('/')}>
            На главную
          </button>
        </div>
      </AppLayout>
    );
  }

  // Участие в компании определяем по /companies/my: владелец, модератор или
  // совпадение user_id (на случай, если список ещё не успел загрузиться).
  const membership = myCompany && myCompany.id === view.id ? myCompany : null;
  const isOwner = membership
    ? membership.is_owner === true || membership.role === 'owner' || user?.id === view.user_id
    : !!user && user.id === view.user_id;
  const isMember = isOwner || !!membership;
  const canManageCategories = isOwner || !!membership?.can_manage_products;
  const canRespond = isOwner || !!membership?.can_respond_reviews;
  const rating = Number(view.rating ?? 0);
  const reviews = Number(view.reviews_count ?? 0);
  const productCount = totalProducts || listings.length ||
    Number((view as unknown as { listings_count?: number }).listings_count ?? 0);

  const tabs: { key: ProfileTab; label: string; count?: number }[] = [
    { key: 'listings', label: 'Витрина', count: productCount },
    { key: 'categories', label: 'Категории', count: shopCategories.length },
    { key: 'about', label: 'О магазине' },
    { key: 'contacts', label: 'Контакты' },
    { key: 'reviews', label: 'Отзывы' },
  ];

  const websiteUrl = safeExternalUrl(view.website);
  const hasCoords = view.lat != null && view.lng != null &&
    Number(view.lat) !== 0 && Number(view.lng) !== 0 &&
    Number.isFinite(Number(view.lat)) && Number.isFinite(Number(view.lng));
  const map = hasCoords && (
    <MapEmbed
      lat={Number(view.lat)}
      lng={Number(view.lng)}
      provider={settings?.map_provider ?? 'yandex'}
    />
  );

  const socials = view.social_links && view.social_links.length > 0 && (
    <div className="ok-shop-socials">
      {view.social_links.map((s: SocialLink, i: number) => {
        const url = safeExternalUrl(s.url);
        if (!url) return null;
        const Icon = SOCIAL_ICONS[s.platform] ?? Globe;
        return (
          <a key={i} href={url} target="_blank" rel="noopener noreferrer"
            className="ok-shop-social" aria-label={s.platform} title={s.platform}>
            <Icon size={17} aria-hidden="true" />
          </a>
        );
      })}
    </div>
  );

  const hours = Object.keys(view.working_hours || {}).length > 0 && (
    <div className="ok-shop-hours">
      {Object.entries(DAYS).map(([key, label]) => (
        <div key={key} className="ok-shop-hour">
          <span>{label}</span>
          <strong>{view.working_hours[key] || '—'}</strong>
        </div>
      ))}
    </div>
  );

  const contactRows = (
    <div className="ok-shop-contacts">
      {view.phone && (
        <div className="ok-shop-contact">
          <span className="ok-shop-contact-icon"><Phone size={17} /></span>
          <div className="ok-shop-contact-body">
            <span>Телефон</span>
            <a href={`tel:${view.phone.replace(/[^+\d]/g, '')}`}>{view.phone}</a>
          </div>
          <CopyButton value={view.phone} label="Телефон" className="ok-shop-copy" iconSize={15} showToast />
        </div>
      )}
      {view.email && (
        <div className="ok-shop-contact">
          <span className="ok-shop-contact-icon"><Mail size={17} /></span>
          <div className="ok-shop-contact-body">
            <span>Email</span>
            <a href={`mailto:${view.email}`}>{view.email}</a>
          </div>
          <CopyButton value={view.email} label="Email" className="ok-shop-copy" iconSize={15} showToast />
        </div>
      )}
      {websiteUrl && (
        <div className="ok-shop-contact">
          <span className="ok-shop-contact-icon"><Globe size={17} /></span>
          <div className="ok-shop-contact-body">
            <span>Сайт</span>
            <a href={websiteUrl} target="_blank" rel="noopener noreferrer">
              {view.website.replace(/^https?:\/\//, '')} <ExternalLink size={12} />
            </a>
          </div>
        </div>
      )}
      {view.address && (
        <div className="ok-shop-contact">
          <span className="ok-shop-contact-icon"><MapPin size={17} /></span>
          <div className="ok-shop-contact-body">
            <span>Адрес</span>
            <strong>{view.address}</strong>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <AppLayout settings={settings} categories={categories} onSearch={onSearch}>
      <Breadcrumbs items={[
        { label: 'Магазины', path: '/stores' },
        { label: view.name },
      ]} />

      {/* ---------- Hero ---------- */}
      <section className="ok-shop-hero ok-shop-fade">
        {view.cover_image ? (
          <img className="ok-shop-hero-cover" src={view.cover_image} alt="" />
        ) : (
          <div className="ok-shop-hero-cover ok-shop-hero-cover--empty" aria-hidden="true">
            <Store size={96} />
          </div>
        )}
        <div className="ok-shop-hero-inner">
          <div className="ok-shop-hero-head">
            <div className="ok-shop-logo">
              {view.logo ? <img src={view.logo} alt={view.name} /> : <Store size={34} />}
            </div>
            <div className="ok-shop-hero-title">
              <p className="ok-shop-eyebrow">
                <Store size={13} /> Магазин
                {view.category ? <> · {view.category}</> : null}
              </p>
              <h1>{view.name}<VerifiedIcon company={view} /></h1>
              <div className="ok-shop-badges">
                {view.is_vip_magazine && (
                  <span className="ok-shop-badge vip"><Star size={12} fill="currentColor" /> VIP-магазин</span>
                )}
                {view.is_recommended && (
                  <span className="ok-shop-badge recommend"><BadgeCheck size={13} /> Рекомендуем</span>
                )}
                {view.is_promoted && (
                  <span className="ok-shop-badge promo"><Megaphone size={13} /> Реклама</span>
                )}
                {view.status === 'pending' && (
                  <span className="ok-shop-badge"><Eye size={12} /> На модерации</span>
                )}
                {view.status === 'rejected' && (
                  <span className="ok-shop-badge"><Eye size={12} /> Не одобрена</span>
                )}
              </div>
            </div>
          </div>

          <div className="ok-shop-hero-metrics">
            <span><Star size={15} fill="currentColor" /> <b><AnimatedNumber value={rating} decimals={1} /></b> · <AnimatedNumber value={reviews} /> {reviews === 1 ? 'отзыв' : 'отзывов'}</span>
            <span><Package size={15} /> <AnimatedNumber value={productCount} /> {pluralGoods(productCount)}</span>
            <span><Users size={15} /> <AnimatedNumber value={subscriberCount} /> подписчиков</span>
          </div>
        </div>
      </section>

      {/* ---------- Метрики и действия ---------- */}
      <div className="ok-shop-actionbar ok-shop-fade">
        <div className="ok-shop-metrics">
          <div className="ok-shop-metric"><strong><AnimatedNumber value={rating} decimals={1} /></strong><span>Рейтинг</span></div>
          <div className="ok-shop-metric"><strong><AnimatedNumber value={reviews} /></strong><span>Отзывы</span></div>
          <div className="ok-shop-metric"><strong><AnimatedNumber value={productCount} /></strong><span>Товары</span></div>
          <div className="ok-shop-metric"><strong><AnimatedNumber value={subscriberCount} /></strong><span>Подписчики</span></div>
        </div>

        <div className="ok-shop-actions">
          {!isMember && (
            <button type="button" className={cn('btn', subscribed ? 'btn-tonal' : 'btn-outline')} onClick={handleSubscribe}>
              <Heart size={16} fill={subscribed ? 'currentColor' : 'none'} />
              {subscribed ? 'Вы подписаны' : 'Подписаться'}
            </button>
          )}
          {view.phone && (
            <a href={`tel:${view.phone.replace(/[^+\d]/g, '')}`} className="btn btn-tonal">
              <Phone size={16} /> Позвонить
            </a>
          )}
          {user && !isMember && (
            <button type="button" className="btn btn-primary" onClick={() => void openChatWithCompany()}>
              <MessageSquare size={16} /> Написать
            </button>
          )}
          {isMember && (
            <button type="button" className="btn btn-primary" onClick={() => navigate('/dashboard/company')}>
              <Grid2X2 size={16} /> Управление витриной
            </button>
          )}
          {isOwner && (
            <>
              <button type="button" className="btn btn-outline" onClick={openShopEdit}>
                <Pencil size={16} /> Редактировать
              </button>
              <button type="button" className="btn btn-danger" onClick={() => { setDeleteConfirmText(''); setDeleteOpen(true); }}>
                <Trash2 size={16} /> Удалить
              </button>
            </>
          )}
          {!isMember && view && (
            <ReportButton
              targetType="store"
              targetId={view.id}
              label="Пожаловаться на магазин"
              variant="button"
            />
          )}
        </div>
      </div>

      {stories.length > 0 && (
        <div className="ok-story-strip">
          {stories.map((s, i) => (
            <button key={s.id} type="button" onClick={() => openStory(i)}
              className="ok-story-thumb" aria-label={s.caption || 'Шопс'}>
              <img src={s.media_url} alt={s.caption} loading="lazy" />
              {s.caption && <span>{s.caption}</span>}
            </button>
          ))}
        </div>
      )}

      {/* ---------- Табы ---------- */}
      <div className="ok-shop-tabs" role="tablist" aria-label="Разделы магазина">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={cn('ok-shop-tab', tab === t.key && 'active')}
          >
            {t.label}
            {t.count !== undefined && <span className="ok-shop-tab-count">{t.count}</span>}
          </button>
        ))}
      </div>

      {/* ---------- Витрина ---------- */}
      {tab === 'listings' && (
        <div className="ok-shop-pane ok-shop-fade">
          <div className="ok-shop-toolbar">
            <div className="ok-shop-search">
              <Search aria-hidden="true" size={18} />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Поиск по товарам магазина"
                aria-label="Поиск по товарам магазина"
              />
              {query && (
                <button type="button" onClick={() => setQuery('')} aria-label="Очистить поиск" className="ok-icon-btn">
                  <X size={16} />
                </button>
              )}
            </div>
            <label className="ok-shop-sort">
              <span>Сортировка</span>
              <select value={sort} onChange={(e) => setSort(e.target.value as ProductSort)}>
                {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </label>
          </div>

          {shopCategories.length > 0 && (
            <div className="ok-shop-chips" aria-label="Категории магазина">
              <button type="button"
                className={cn('ok-shop-chip', !activeCategory && 'selected')}
                onClick={() => setActiveCategory('')}>
                Все товары
              </button>
              {shopCategories.map((c) => (
                <button key={c.id} type="button"
                  className={cn('ok-shop-chip', activeCategory === c.id && 'selected')}
                  onClick={() => setActiveCategory(activeCategory === c.id ? '' : c.id)}>
                  {c.name}
                  {!!c.products_count && <span>{c.products_count}</span>}
                </button>
              ))}
            </div>
          )}

          {activePromos.length > 0 && !query && !activeCategory && (
            <section className="ok-shop-section">
              <div className="ok-section-heading">
                <h2><Tag size={19} /> Акции и продвижение</h2>
              </div>
              <div className="ok-listing-grid">
                {activePromos.map((l) => <ListingCard key={l.id} listing={l} />)}
              </div>
            </section>
          )}

          {productsLoading ? (
            <div className="ok-listing-grid" style={{ marginTop: 16 }}>
              {Array.from({ length: 6 }).map((_, i) => <ListingCardSkeleton key={i} />)}
            </div>
          ) : products.length === 0 ? (
            <div className="ok-empty-state ok-shop-empty">
              <Store size={42} />
              <h3>{query || activeCategory ? 'Ничего не найдено' : 'Товаров пока нет'}</h3>
              <p>
                {query || activeCategory
                  ? 'Попробуйте изменить запрос или выбрать другую категорию.'
                  : 'Магазин ещё не разместил товары на витрине.'}
              </p>
              {(query || activeCategory) && (
                <button type="button" className="btn btn-tonal"
                  onClick={() => { setQuery(''); setActiveCategory(''); }}>
                  Сбросить фильтры
                </button>
              )}
            </div>
          ) : (
            <div className="ok-listing-grid ok-shop-product-grid">
              {products.map((l) => <ListingCard key={l.id} listing={l} />)}
            </div>
          )}

          {!query && !activeCategory && auctions.length > 0 && (
            <section className="ok-shop-section">
              <div className="ok-section-heading">
                <h2><Gavel size={19} /> Аукционы</h2>
              </div>
              <div className="ok-listing-grid">
                {auctions.map((l) => <ListingCard key={l.id} listing={l} />)}
              </div>
            </section>
          )}
        </div>
      )}

      {/* ---------- Категории магазина ---------- */}
      {tab === 'categories' && (
        <div className="ok-shop-pane ok-shop-fade">
          {shopCategories.length === 0 ? (
            <div className="ok-empty-state ok-shop-empty">
              <Grid2X2 size={42} />
              <h3>Категорий пока нет</h3>
              <p>Категории магазина создаются в разделе «Категории товаров» кабинета компании — так товары удобнее группировать.</p>
              {canManageCategories && (
                <button type="button" className="btn btn-primary" onClick={() => navigate('/dashboard/company')}>
                  Управлять категориями
                </button>
              )}
            </div>
          ) : (
            <div className="ok-shop-cat-grid">
              {shopCategories.map((c) => (
                <button key={c.id} type="button" className="ok-shop-cat-card"
                  onClick={() => { setActiveCategory(c.id); setTab('listings'); }}>
                  <span className="ok-shop-cat-icon"><Grid2X2 size={20} /></span>
                  <span className="ok-shop-cat-text">
                    <strong>{c.name}</strong>
                    <small>{c.products_count ?? 0} {pluralGoods(c.products_count ?? 0)}</small>
                  </span>
                  <ChevronRight size={17} />
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ---------- О магазине ---------- */}
      {tab === 'about' && (
        <div className="ok-shop-pane ok-shop-fade">
          <div className="ok-shop-info-grid">
            <section className="ok-shop-info-card">
              <h2>Описание</h2>
              <p className="ok-shop-description">
                {view.description || 'Магазин пока не добавил описание.'}
              </p>
              {hours && (
                <>
                  <h3 className="ok-shop-subhead"><Clock size={16} /> График работы</h3>
                  {hours}
                </>
              )}
            </section>

            <section className="ok-shop-info-card">
              <h2>Контакты</h2>
              {contactRows}
              {socials}
              {map && <div className="ok-shop-map">{map}</div>}
            </section>

            {(view.inn || view.ogrn || view.kpp || view.legal_address || view.bank) && (
              <section className="ok-shop-info-card full">
                <h2>Реквизиты</h2>
                <div className="ok-requisites">
                  {view.inn && <div>ИНН: <b>{view.inn}</b></div>}
                  {view.ogrn && <div>ОГРН: <b>{view.ogrn}</b></div>}
                  {view.kpp && <div>КПП: <b>{view.kpp}</b></div>}
                  {view.legal_address && <div>Юр. адрес: <b>{view.legal_address}</b></div>}
                  {view.bank && <div>Банк: <b>{view.bank}</b></div>}
                </div>
              </section>
            )}
          </div>

          {posts.length > 0 && (
            <section className="ok-shop-section">
              <div className="ok-section-heading"><h2>Публикации</h2></div>
              <div className="ok-listing-grid">
                {posts.map((p) => <PostCard key={p.id} post={p} />)}
              </div>
            </section>
          )}
        </div>
      )}

      {/* ---------- Контакты ---------- */}
      {tab === 'contacts' && (
        <div className="ok-shop-pane ok-shop-fade">
          <div className="ok-shop-info-grid">
            <section className="ok-shop-info-card">
              <h2>Как связаться</h2>
              {contactRows}
              {socials}
              {!view.phone && !view.email && !view.website && !view.address && (
                <p className="ok-muted" style={{ fontSize: 13 }}>
                  Магазин не указал контакты. Написать продавцу можно через кнопку «Написать».
                </p>
              )}
            </section>
            {map && (
              <section className="ok-shop-info-card">
                <h2>На карте</h2>
                {view.address && <p className="ok-muted" style={{ fontSize: 13, marginBottom: 12 }}><MapPin size={14} /> {view.address}</p>}
                <div className="ok-shop-map">{map}</div>
              </section>
            )}
            {hours && (
              <section className="ok-shop-info-card full">
                <h2><Clock size={17} style={{ verticalAlign: '-3px', color: 'var(--primary)' }} /> График работы</h2>
                {hours}
              </section>
            )}
          </div>
        </div>
      )}

      {/* ---------- Отзывы ---------- */}
      {tab === 'reviews' && (
        <div className="ok-shop-pane ok-shop-fade">
          <ReviewsSection targetType="company" targetId={view.id} canRespond={canRespond} />
        </div>
      )}

      <Modal open={editOpen && isOwner} onClose={() => setEditOpen(false)} title="Редактировать магазин" size="md">
        <label className="label">Название</label>
        <input className="input mb-3" value={editName} onChange={(e) => setEditName(e.target.value)} maxLength={120} />
        <label className="label">Описание</label>
        <textarea className="input mb-3 resize-none" rows={4} value={editDescription} onChange={(e) => setEditDescription(e.target.value)} maxLength={5000} />
        <label className="label">Телефон</label>
        <input className="input mb-3" value={editPhone} onChange={(e) => setEditPhone(e.target.value)} maxLength={40} />
        <label className="label">Email</label>
        <input className="input mb-3" value={editEmail} onChange={(e) => setEditEmail(e.target.value)} maxLength={120} />
        <label className="label">Сайт</label>
        <input className="input mb-3" value={editWebsite} onChange={(e) => setEditWebsite(e.target.value)} maxLength={200} />
        <label className="label">Адрес</label>
        <input className="input mb-3" value={editAddress} onChange={(e) => setEditAddress(e.target.value)} maxLength={300} />
        <div className="flex gap-2">
          <button type="button" className="btn btn-outline flex-1" onClick={() => setEditOpen(false)} disabled={savingShop}>Отмена</button>
          <button type="button" className="btn btn-primary flex-1" onClick={saveShopEdit} disabled={savingShop}>
            {savingShop ? 'Сохранение…' : 'Сохранить'}
          </button>
        </div>
      </Modal>

      <Modal open={deleteOpen && isOwner} onClose={() => setDeleteOpen(false)} title="Удалить магазин?" size="sm">
        <p style={{ fontSize: 14, lineHeight: 1.6, marginBottom: 10 }}>
          Магазин и его витрина будут удалены навсегда. Это действие необратимо.
        </p>
        <p className="ok-muted" style={{ fontSize: 13, marginBottom: 8 }}>
          Для подтверждения введите название магазина: <strong>{company?.name}</strong>
        </p>
        <input className="input mb-3" value={deleteConfirmText} onChange={(e) => setDeleteConfirmText(e.target.value)} />
        <div className="flex gap-2">
          <button type="button" className="btn btn-outline flex-1" onClick={() => setDeleteOpen(false)} disabled={deletingShop}>Отмена</button>
          <button
            type="button"
            className="btn btn-danger flex-1"
            onClick={confirmShopDelete}
            disabled={deletingShop || deleteConfirmText.trim() !== (company?.name ?? '').trim()}
          >
            {deletingShop ? 'Удаление…' : 'Удалить'}
          </button>
        </div>
      </Modal>
    </AppLayout>
  );
}

function PostCard({ post }: { post: CompanyPost }) {
  return (
    <div className="ok-post-card">
      {post.media_urls && post.media_urls.length > 0 && (
        <div className={cn('ok-post-media', post.media_urls.length > 1 && 'two')}>
          {post.media_urls.slice(0, 4).map((url, i) => (
            <img key={i} src={url} alt="" loading="lazy" />
          ))}
        </div>
      )}
      <div className="ok-post-body">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {post.is_pinned && <span className="badge">Закреплено</span>}
          <h3>{post.title}</h3>
        </div>
        <p className="ok-muted" style={{ marginTop: 8, whiteSpace: 'pre-wrap', fontSize: 14, lineHeight: 1.6 }}>
          {post.content}
        </p>
        <div className="ok-post-meta">
          <span><Eye size={12} /> {post.views}</span>
          <span>{new Date(post.created_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })}</span>
        </div>
      </div>
    </div>
  );
}
