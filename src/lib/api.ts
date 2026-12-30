import type { LegacyAny, LegacyAnyRecord, LegacyAnyArray } from '@/lib/legacyTypes';
import { get, post, patch, put, del, apiRequest, getApiUrl } from '@/lib/http';
import type { SiteTemplate } from '@/lib/templates';
import { Category, CategoryFilter, Listing, Profile, SiteSettings, Promotion, Company, CompanyStory, CompanyPost, ShopFeedItem, Conversation, Message, Notification, NotificationSettings, AdminNotificationSettings, PaymentProvider, PaymentTransaction, Review, ReviewComplaint, CompanyMember, UserStory, Broadcast, RatingAggregate, PaidService, CompanyServiceOrder, MyCompany, ShopPromotion, CompanyCategory, CompanyShopInfo, ForumCategory, ForumTopic, ForumPost, TeamRole, TeamMember, AccessInfo, CompanyVerificationStatus, CompanyVerificationRequest, CompanyVerificationInfo, CompanyVerificationAdminItem, CompanyVerificationDetail, UserRole } from '@/lib/types';

const TOKEN_KEY = 'board_token';

/**
 * @deprecated JWT больше не хранится в localStorage: токен в JS-доступном
 * хранилище крадётся при любой XSS. Сессия живёт в httpOnly cookie, которую
 * выставляет сервер. Функции сохранены для совместимости всех вызовов:
 * legacy-значение удаляется, новый токен не записывается.
 */
export function getToken(): string | null {
  if (typeof localStorage !== 'undefined') {
    try { localStorage.removeItem(TOKEN_KEY); } catch { /* хранилище недоступно */ }
  }
  return null;
}

export function setToken(token: string | null): void {
  void token; // сохранение JWT отключено намеренно (XSS-риск), см. комментарий выше
  if (typeof localStorage === 'undefined') return;
  try { localStorage.removeItem(TOKEN_KEY); } catch { /* хранилище недоступно */ }
}

/**
 * POST /api/auth/verify-email.
 *
 * ВАЖНО: сервер НЕ выдаёт сессию в ветке «уже подтверждён» (known-email Takeover
 * угроза), поэтому token/user опциональны и их отсутствие — норма. Обычный
 * переход по ссылке из письма тоже возвращает только { message, email };
 * сессия выдаётся лишь при подтверждении кодом email+code.
 */
export interface VerifyEmailResponse {
  message?: string;
  email?: string;
  already?: boolean;
  token?: string;
  user?: LegacyAnyRecord | null;
}

export function verifyEmailRequest(
  payload: { token?: string; email?: string; code?: string },
  signal?: AbortSignal
): Promise<VerifyEmailResponse> {
  return post<VerifyEmailResponse>('/auth/verify-email', payload, undefined, signal);
}

/** Upload a single file via POST /api/upload and return the absolute URL. */
export async function uploadFile(file: File): Promise<string> {
  const formData = new FormData();
  formData.append('file', file);
  const data = await apiRequest<{ url: string }>('POST', '/upload', {
    body: formData,
    token: getToken() ?? undefined,
  });
  const url = data.url;
  if (/^https?:\/\//.test(url)) return url;
  const base = getApiUrl().replace(/\/api$/, '');
  return `${base}${url.startsWith('/') ? url : `/${url}`}`;
}

/** Приватный документ (верификация): возвращает стабильный путь для БД. */
export async function uploadPrivateFile(file: File): Promise<string> {
  const formData = new FormData();
  formData.append('file', file);
  const data = await apiRequest<{ path: string }>('POST', '/upload/private', {
    body: formData,
    token: getToken() ?? undefined,
  });
  return data.path;
}

// ===================== Data normalization =====================
// The REST backend returns flat rows (snake_case), while the existing UI
// consumes nested objects (listing.profiles / listing.categories / etc.).
// These helpers rebuild the expected shapes.

type FlatListingRow = LegacyAnyRecord;

function normalizeProfileFromListing(row: FlatListingRow): Profile | null {
  if (row.user_name === undefined && row.user_phone === undefined) return null;
  return {
    id: row.user_id,
    email: row.user_email ?? '',
    name: row.user_name ?? '',
    phone: row.user_phone ?? '',
    role: row.user_role ?? 'user',
    business_name: row.business_name ?? null,
    business_logo: row.business_logo ?? null,
    business_description: row.business_description ?? null,
    is_blocked: !!row.user_is_blocked,
    created_at: row.created_at ?? '',
  } as Profile;
}

function normalizeCategoryFromListing(row: FlatListingRow): Category | null {
  if (row.category_name === undefined && row.category_slug === undefined) return null;
  return {
    id: row.category_id_ref ?? row.category_id,
    name: row.category_name ?? '',
    slug: row.category_slug ?? '',
    icon: row.category_icon ?? 'Tag',
    parent_id: row.category_parent_id ?? null,
    sort_order: 0,
    is_active: true,
    created_at: row.created_at ?? '',
  } as Category;
}

function normalizeCompanyFromListing(row: FlatListingRow): Company | null {
  if (row.company_name === undefined && row.company_slug === undefined) return null;
  return {
    id: row.company_id ?? '',
    user_id: row.company_user_id ?? row.user_id,
    name: row.company_name ?? '',
    slug: row.company_slug ?? '',
    logo: row.company_logo ?? '',
    cover_image: row.company_cover_image ?? '',
    description: '',
    phone: '',
    email: '',
    website: '',
    social_links: [],
    address: '',
    working_hours: {},
    rating: row.company_rating ?? 0,
    reviews_count: 0,
    is_verified: !!row.company_is_verified,
    is_active: true,
    created_at: row.created_at ?? '',
    updated_at: row.created_at ?? '',
  } as Company;
}

/** Rebuild a Listing from a flat backend row into the nested UI shape. */
export function normalizeListing(row: FlatListingRow): Listing {
  return {
    id: row.id,
    title: row.title,
    slug: row.slug,
    description: row.description,
    price: row.price,
    currency: row.currency,
    category_id: row.category_id ?? null,
    city: row.city,
    district: row.district ?? null,
    images: Array.isArray(row.images) ? row.images : [],
    status: row.status,
    user_id: row.user_id,
    phone: row.phone ?? null,
    hide_phone: !!row.hide_phone,
    views_count: row.views_count ?? 0,
    condition: row.condition ?? '',
    is_featured: !!row.is_featured,
    featured_until: row.featured_until ?? null,
    is_highlighted: !!row.is_highlighted,
    highlighted_until: row.highlighted_until ?? null,
    is_urgent: !!row.is_urgent,
    urgent_until: row.urgent_until ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    company_id: row.company_id ?? null,
    company_slug: row.company_slug ?? null,
    seller_role: row.user_role ?? row.seller_role ?? null,
    lat: row.lat ?? null,
    lng: row.lng ?? null,
    type: row.type ?? 'regular',
    is_shop_product: !!row.is_shop_product,
    company_category_id: row.company_category_id ?? null,
    company_category: row.company_category && typeof row.company_category === 'object'
      ? row.company_category as CompanyCategory
      : null,
    // Характеристики категории (площадь, комнаты, марка…) — без них форма
    // редактирования открывалась с пустыми «Параметрами».
    filters: Array.isArray(row.filters) ? row.filters : undefined,
    sensitive: row.sensitive && typeof row.sensitive === 'object' ? row.sensitive : undefined,
    video_url: row.video_url ?? '',
    auction_id: row.auction_id ?? null,
    auction_current_price: row.auction_current_price != null ? Number(row.auction_current_price) : null,
    auction_buy_now: row.auction_buy_now != null ? Number(row.auction_buy_now) : null,
    auction_end_time: row.auction_end_time ?? null,
    auction_status: row.auction_status ?? null,
    profiles: normalizeProfileFromListing(row) ?? undefined,
    categories: normalizeCategoryFromListing(row) ?? undefined,
    companies: normalizeCompanyFromListing(row) ?? undefined,
  } as Listing;
}

function normalizeConversation(row: LegacyAnyRecord): Conversation {
  // listing object может прийти в двух форматах: строка из JOIN (listing_*)
  // или вложенный объект { id, title, slug, price, currency, images, ... }
  let listing: Conversation['listing'] | undefined;
  if (row.listing && typeof row.listing === 'object') {
    listing = {
      id: row.listing.id,
      title: row.listing.title ?? '',
      slug: row.listing.slug ?? '',
      price: row.listing.price ?? 0,
      currency: row.listing.currency ?? 'RUB',
      images: Array.isArray(row.listing.images) ? row.listing.images : [],
      category_name: row.listing.category_name ?? '',
      category_icon: row.listing.category_icon ?? '',
      description: row.listing.description ?? '',
      city: row.listing.city ?? '',
    };
  } else if (row.listing_title || row.listing_slug) {
    listing = {
      id: row.listing_id_ref ?? row.listing_id,
      title: row.listing_title ?? '',
      slug: row.listing_slug ?? '',
      price: row.listing_price ?? 0,
      currency: 'RUB',
      images: Array.isArray(row.listing_images) ? row.listing_images : [],
    };
  }

  return {
    id: row.id,
    listing_id: row.listing_id ?? null,
    ad_id: row.listing_id ?? row.ad_id ?? null,
    buyer_id: row.buyer_id,
    seller_id: row.seller_id,
    conversation_type: row.conversation_type ?? 'personal',
    order_id: row.order_id ?? null,
    is_support: !!row.is_support,
    subject: row.subject ?? null,
    ticket_status: row.ticket_status ?? 'open',
    last_message: row.last_message ?? null,
    last_message_at: row.last_message_at ?? null,
    unread_count: row.unread_count ?? 0,
    other_participant: row.other_participant ?? undefined,
    listing: listing ?? undefined,
    created_at: row.created_at,
    listings: row.listing_id_ref
      ? ({
          id: row.listing_id_ref,
          title: row.listing_title ?? '',
          slug: row.listing_slug ?? '',
          price: row.listing_price ?? 0,
          currency: 'RUB',
          images: Array.isArray(row.listing_images) ? row.listing_images : [],
        } as unknown as Listing)
      : undefined,
    buyer: row.buyer_name || row.buyer_business_name
      ? ({
          id: row.buyer_id,
          name: row.buyer_name ?? '',
          email: row.buyer_email ?? '',
          phone: row.buyer_phone ?? '',
          role: row.buyer_role ?? 'user',
          business_name: row.buyer_business_name ?? null,
          business_logo: null,
          business_description: null,
          is_blocked: false,
          created_at: '',
        } as unknown as Profile)
      : undefined,
    seller: row.seller_name || row.seller_business_name
      ? ({
          id: row.seller_id,
          name: row.seller_name ?? '',
          email: row.seller_email ?? '',
          phone: row.seller_phone ?? '',
          role: row.seller_role ?? 'user',
          business_name: row.seller_business_name ?? null,
          business_logo: null,
          business_description: null,
          is_blocked: false,
          created_at: '',
        } as unknown as Profile)
      : undefined,
  } as Conversation;
}

function normalizeStory(row: LegacyAnyRecord): CompanyStory {
  return {
    id: row.id,
    company_id: row.company_id,
    media_url: row.media_url,
    media_type: row.media_type ?? 'image',
    caption: row.caption ?? '',
    cover_image: row.cover_image ?? undefined,
    expires_at: row.expires_at,
    is_active: !!row.is_active,
    views: row.views ?? 0,
    created_at: row.created_at,
    companies: row.company_name
      ? ({
          id: row.company_id,
          name: row.company_name,
          slug: row.company_slug ?? '',
          logo: row.company_logo ?? '',
        } as unknown as Company)
      : undefined,
  } as CompanyStory;
}

// ===================== Categories =====================

/**
 * GET /api/categories/:idOrSlug/filters — описание фильтров категории.
 * Принимается и id, и slug. Для родительской категории приходят фильтры
 * всех подкатегорий, схлопнутые по ключу.
 */
export async function fetchCategoryFilters(
  categoryIdOrSlug: string
): Promise<{
  category: { id: string; name: string; slug: string };
  filters: CategoryFilter[];
  is_leaf: boolean;
  subcategories_count: number;
}> {
  return get<{
    category: { id: string; name: string; slug: string };
    filters: CategoryFilter[];
    is_leaf: boolean;
    subcategories_count: number;
  }>(`/categories/${encodeURIComponent(categoryIdOrSlug)}/filters`);
}

export async function fetchCategories(): Promise<Category[]> {
  try {
    const { categories } = await apiRequest<{ categories: Category[] }>('GET', '/categories', {
      notifyOnError: false,
      retries: 2,
    });
    // Backend returns a nested tree; the UI expects a flat list.
    const flat: Category[] = [];
    const walk = (list: Category[]) => {
      for (const c of list) {
        const { children, ...rest } = c as Category & { children?: Category[] };
        flat.push(rest as Category);
        if (children && children.length) walk(children);
      }
    };
    walk(categories ?? []);
    return flat;
  } catch {
    return [];
  }
}

// ===================== Settings =====================

export async function fetchSiteSettings(): Promise<SiteSettings | null> {
  try {
    const { settings } = await apiRequest<{ settings: SiteSettings | null }>('GET', '/settings', {
      notifyOnError: false,
      retries: 2,
    });
    return settings;
  } catch {
    return null;
  }
}

// ===================== Promotions =====================

export async function fetchPromotions(): Promise<Promotion[]> {
  const { promotions } = await get<{ promotions: Promotion[] }>('/promotions');
  return promotions ?? [];
}

// ===================== Listings =====================

export interface FetchListingsOptions {
  categorySlug?: string;
  city?: string;
  /** Регион (slug или несколько через запятую) — для SEO-лендингов. */
  region?: string;
  search?: string;
  priceMin?: number;
  priceMax?: number;
  condition?: string;
  status?: string;
  companyId?: string;
  companyOnly?: boolean;
  /** Тип продавца: private — частные лица, company — компании. */
  sellerType?: 'private' | 'company';
  /** Только компании, проверенные администрацией. */
  verifiedOnly?: boolean;
  userId?: string;
  limit?: number;
  offset?: number;
  page?: number;
  orderBy?: string;
  ascending?: boolean;
  /** Сортировка по административно разрешённой характеристике (is_sortable). */
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  type?: 'all' | 'regular' | 'auction';
  /** Параметры категории; сериализуются как filters[key]=… и filters[key_min]=… */
  categoryFilters?: Record<string, import('@/features/classification/serialize').FilterApiValue>;
  /** Только продвигаемые объявления — фильтруется на сервере, не на клиенте. */
  featured?: boolean;
  /** Убрать VIP из обычной ленты (они показываются в VIP-карусели). */
  excludeFeatured?: boolean;
  /** Отмена запроса (AbortController в хуках/страницах). */
  signal?: AbortSignal;
}

interface ListingsResponse {
  listings: FlatListingRow[];
  total: number;
  page: number;
  totalPages: number;
}

export async function fetchListings(opts: FetchListingsOptions = {}): Promise<{ listings: Listing[]; total: number }> {
  const limit = opts.limit ?? 20;
  // Prefer explicit page, else derive from offset (for backward compat).
  const page = opts.page ?? Math.floor((opts.offset ?? 0) / limit) + 1;

  const params = new URLSearchParams();
  if (opts.categorySlug) params.set('categorySlug', opts.categorySlug);
  if (opts.city) params.set('city', opts.city);
  if (opts.region) params.set('region', opts.region);
  if (opts.search) params.set('search', opts.search);
  if (opts.priceMin !== undefined) params.set('priceMin', String(opts.priceMin));
  if (opts.priceMax !== undefined) params.set('priceMax', String(opts.priceMax));
  if (opts.condition) params.set('condition', opts.condition);
  if (opts.status) params.set('status', opts.status);
  if (opts.companyId) params.set('companyId', opts.companyId);
  if (opts.companyOnly) params.set('companyOnly', 'true');
  if (opts.sellerType) params.set('sellerType', opts.sellerType);
  if (opts.verifiedOnly) params.set('verified', '1');
  if (opts.featured) params.set('featured', 'true');
  if (opts.excludeFeatured) params.set('excludeFeatured', 'true');
  if (opts.userId) params.set('userId', opts.userId);
  if (opts.type && opts.type !== 'all') params.set('type', opts.type);
  // Параметры категории: range -> key_min/key_max, multiselect -> несколько
  // значений одного ключа, checkbox -> key=true.
  for (const [key, raw] of Object.entries(opts.categoryFilters ?? {})) {
    if (raw === undefined || raw === null || raw === '' || raw === false) continue;
    if (typeof raw === 'boolean') {
      if (raw) params.append(`filters[${key}]`, 'true');
      continue;
    }
    if (Array.isArray(raw)) {
      for (const v of raw) if (v !== '') params.append(`filters[${key}]`, String(v));
      continue;
    }
    if (typeof raw === 'object' && !Array.isArray(raw)) {
      // Только диапазоны дают key_min/key_max; структурированные адрес и
      // координаты в URL-фильтры каталога не попадают.
      if ('min' in raw || 'max' in raw) {
        const range = raw as { min?: string | number; max?: string | number };
        if (range.min !== undefined && range.min !== '') params.append(`filters[${key}_min]`, String(range.min));
        if (range.max !== undefined && range.max !== '') params.append(`filters[${key}_max]`, String(range.max));
      }
      continue;
    }
    params.append(`filters[${key}]`, String(raw));
  }
  params.set('page', String(page));
  params.set('limit', String(limit));

  // Сортировка по характеристике has priority over the legacy `sort` mapping.
  if (opts.sortBy) {
    params.set('sortBy', opts.sortBy);
    params.set('sortDir', opts.sortDir ?? 'desc');
  }

  // Map Supabase-style orderBy to backend sort values.
  if (opts.orderBy) {
    let sort = 'new';
    if (opts.orderBy === 'views_count') sort = 'popular';
    else if (opts.orderBy === 'price') sort = opts.ascending ? 'price_asc' : 'price_desc';
    else if (opts.orderBy === 'created_at') sort = 'new';
    params.set('sort', sort);
  }

  const qs = params.toString();
  const data = await get<ListingsResponse>(`/listings${qs ? `?${qs}` : ''}`, undefined, opts.signal);
  const listings = (data.listings ?? []).map(normalizeListing);
  return { listings, total: data.total ?? 0 };
}

export async function fetchListingBySlug(slug: string, signal?: AbortSignal): Promise<Listing | null> {
  const data = await get<{ listing: FlatListingRow }>(`/listings/${encodeURIComponent(slug)}`, undefined, signal);
  if (!data?.listing) return null;
  return normalizeListing(data.listing);
}

/**
 * Объявление по id (без слага). Возвращает и характеристики категории
 * (`filters`), которые нужны форме редактирования — поэтому используется
 * в CreateListingPage вместо перебора списка «моих объявлений».
 */
export async function fetchListingById(id: string): Promise<Listing | null> {
  const row = await get<FlatListingRow>(`/listings/by-id/${encodeURIComponent(id)}`);
  if (!row || !row.id) return null;
  return normalizeListing(row);
}

export async function fetchFeaturedListings(limit = 8): Promise<Listing[]> {
  const data = await get<{ listings: FlatListingRow[] }>(`/listings/featured?limit=${limit}`);
  return (data.listings ?? []).map(normalizeListing);
}

export async function fetchPopularListings(limit = 8): Promise<Listing[]> {
  const data = await get<{ listings: FlatListingRow[] }>(`/listings/popular?limit=${limit}`);
  return (data.listings ?? []).map(normalizeListing);
}

export async function fetchNewListings(limit = 8): Promise<Listing[]> {
  const data = await get<{ listings: FlatListingRow[] }>(`/listings/new?limit=${limit}`);
  return (data.listings ?? []).map(normalizeListing);
}

export async function fetchUserListings(userId: string, signal?: AbortSignal): Promise<Listing[]> {
  const data = await get<{ listings: FlatListingRow[] }>(`/listings/user/${encodeURIComponent(userId)}`, undefined, signal);
  return (data.listings ?? []).map(normalizeListing);
}

export async function fetchCompanyListings(companyId: string): Promise<Listing[]> {
  try {
    const data = await apiRequest<{ listings: FlatListingRow[] }>(
      'GET',
      `/listings/company/${encodeURIComponent(companyId)}`,
      { notifyOnError: false, retries: 1 },
    );
    return (data.listings ?? []).map(normalizeListing);
  } catch {
    return [];
  }
}

/** Продвинутые (boosted/featured) объявления компании — для витрины «Акции/скидки». */
export async function fetchListingsForCompanyBoost(companyId: string): Promise<Listing[]> {
  try {
    const data = await apiRequest<{ listings: FlatListingRow[] }>(
      'GET',
      `/listings/company/${encodeURIComponent(companyId)}`,
      { notifyOnError: false, retries: 1 },
    );
    return (data.listings ?? [])
      .filter((r) => r.status === 'boosted' || r.is_featured)
      .map(normalizeListing);
  } catch {
    return [];
  }
}

export async function createListing(payload: LegacyAnyRecord): Promise<Listing> {
  const data = await post<{ listing: FlatListingRow }>('/listings', payload, getToken() ?? undefined);
  return normalizeListing(data.listing);
}

export async function updateListing(id: string, payload: LegacyAnyRecord): Promise<Listing> {
  const data = await patch<{ listing: FlatListingRow }>(`/listings/${encodeURIComponent(id)}`, payload, getToken() ?? undefined);
  return normalizeListing(data.listing);
}

export async function deleteListing(id: string): Promise<void> {
  await del(`/listings/${encodeURIComponent(id)}`, getToken() ?? undefined);
}

export async function completeListing(id: string): Promise<void> {
  await updateListing(id, { status: 'completed' });
}

// ===================== Profiles =====================

export async function fetchProfile(userId: string): Promise<Profile | null> {
  const data = await get<{ profile: Profile }>(`/profiles/${encodeURIComponent(userId)}`);
  return data?.profile ?? null;
}

export async function updateProfile(payload: Partial<Profile>): Promise<Profile> {
  const data = await patch<{ user: Profile }>('/profiles/me', payload, getToken() ?? undefined);
  return data.user;
}

// ===================== Promo Campaigns =====================

export async function applyPromoCode(code: string): Promise<{ success: boolean; amount: number; message: string; campaign: LegacyAny }> {
  return post('/promos/apply', { code }, getToken() ?? undefined);
}

export async function fetchActivePromos(): Promise<LegacyAnyArray> {
  const data = await get<{ promos: LegacyAnyArray }>('/promos/active', getToken() ?? undefined);
  return data.promos ?? [];
}

export async function fetchAdminPromos(): Promise<LegacyAnyArray> {
  const data = await get<{ campaigns: LegacyAnyArray }>('/admin/promos', getToken() ?? undefined);
  return data.campaigns ?? [];
}

export async function createAdminPromo(payload: LegacyAny): Promise<LegacyAny> {
  const data = await post<{ campaign: LegacyAny }>('/admin/promos', payload, getToken() ?? undefined);
  return data.campaign;
}

export async function updateAdminPromo(id: string, payload: LegacyAny): Promise<LegacyAny> {
  const data = await patch<{ campaign: LegacyAny }>(`/admin/promos/${encodeURIComponent(id)}`, payload, getToken() ?? undefined);
  return data.campaign;
}

export async function deleteAdminPromo(id: string): Promise<void> {
  await del(`/admin/promos/${encodeURIComponent(id)}`, getToken() ?? undefined);
}

// ===================== Views =====================

export async function incrementViews(listingId: string, signal?: AbortSignal): Promise<void> {
  await post(`/listings/${encodeURIComponent(listingId)}/views`, undefined, undefined, signal);
}

export async function incrementStoryViews(storyId: string): Promise<void> {
  await post(`/stories/${encodeURIComponent(storyId)}/views`);
}

// ===================== Favorites =====================

export async function fetchFavorites(signal?: AbortSignal): Promise<Listing[]> {
  const all: Listing[] = [];
  let offset = 0;
  const limit = 200;
  try {
    // Сервер отдаёт избранное страницами (максимум 200 за запрос): проходим
    // все страницы, чтобы список не обрезался и совпадал с приложением.
    for (let page = 0; page < 50; page += 1) {
      const data = await apiRequest<{ favorites: FlatListingRow[]; has_more?: boolean }>(
        'GET',
        `/favorites?limit=${limit}&offset=${offset}`,
        {
          token: getToken() ?? undefined,
          signal,
          notifyOnError: false,
          retries: 1,
        },
      );
      const rows = data.favorites ?? [];
      all.push(...rows.map((f) => normalizeListing(f)));
      if (!data.has_more || rows.length === 0) break;
      offset += rows.length;
    }
    return all;
  } catch {
    return all;
  }
}

export async function addFavorite(listingId: string): Promise<void> {
  await post(`/favorites/${encodeURIComponent(listingId)}`, undefined, getToken() ?? undefined);
}

export async function removeFavorite(listingId: string): Promise<void> {
  await del(`/favorites/${encodeURIComponent(listingId)}`, getToken() ?? undefined);
}

export async function isFavorite(listingId: string, signal?: AbortSignal): Promise<boolean> {
  const favs = await fetchFavorites(signal);
  return favs.some((l) => l.id === listingId);
}

// ===================== Conversations / Messages =====================

export async function fetchConversations(): Promise<Conversation[]> {
  const data = await get<{ conversations: LegacyAnyRecord[] }>('/conversations', getToken() ?? undefined);
  return (data.conversations ?? []).map(normalizeConversation);
}

/** Суммарное количество непрочитанных сообщений по всем диалогам. */
export async function fetchUnreadMessages(): Promise<number> {
  const conversations = await fetchConversations();
  return (conversations ?? []).reduce((sum, c) => sum + (c.unread_count ?? 0), 0);
}

export async function findOrCreateConversation(listingId: string, sellerId: string): Promise<Conversation> {
  const data = await post<{ conversation: LegacyAnyRecord }>(
    '/conversations',
    { listing_id: listingId, seller_id: sellerId },
    getToken() ?? undefined
  );
  return normalizeConversation(data.conversation);
}

/** Детали диалога: данные объявления, участники, последнее сообщение. */
export async function fetchConversationById(conversationId: string): Promise<Conversation | null> {
  const data = await get<{ conversation: LegacyAnyRecord }>(
    `/conversations/${encodeURIComponent(conversationId)}`,
    getToken() ?? undefined
  );
  if (!data?.conversation) return null;
  return normalizeConversation(data.conversation);
}

export async function fetchMessages(conversationId: string): Promise<Message[]> {
  const data = await get<{ messages: Message[] }>(`/conversations/${encodeURIComponent(conversationId)}/messages`, getToken() ?? undefined);
  return data.messages ?? [];
}

export async function sendMessage(conversationId: string, body: string): Promise<Message> {
  const data = await post<{ message: Message }>(
    `/conversations/${encodeURIComponent(conversationId)}/messages`,
    { body },
    getToken() ?? undefined
  );
  return data.message;
}

export async function sendMessageWithAttachment(
  conversationId: string,
  body: string,
  file?: File | null,
  durationSeconds?: number | null
): Promise<Message> {
  const formData = new FormData();
  formData.append('body', body ?? '');
  if (file) formData.append('file', file);
  // Длительность нужна только голосовым — проигрыватель строит по ней шкалу.
  if (durationSeconds != null && durationSeconds > 0) {
    formData.append('duration_seconds', String(Math.round(durationSeconds)));
  }
  const data = await apiRequest<{ message: Message }>('POST', `/conversations/${encodeURIComponent(conversationId)}/messages`, {
    body: formData,
    token: getToken() ?? undefined,
  });
  return data.message;
}

export async function markConversationRead(conversationId: string): Promise<void> {
  await patch(`/conversations/${encodeURIComponent(conversationId)}/read`, undefined, getToken() ?? undefined);
}

export async function updateMessage(
  conversationId: string,
  messageId: string,
  body: string
): Promise<Message> {
  const data = await patch<{ message: Message }>(
    `/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}`,
    { body },
    getToken() ?? undefined
  );
  return data.message;
}

export async function deleteMessage(conversationId: string, messageId: string): Promise<void> {
  await del(
    `/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}`,
    getToken() ?? undefined
  );
}

// --- Support tickets ---

export async function createSupportTicket(subject: string, body: string, attachment?: File | null): Promise<{ conversation: Conversation; message: Message }> {
  const formData = new FormData();
  formData.append('subject', subject);
  formData.append('body', body);
  if (attachment) formData.append('file', attachment);
  return apiRequest('POST', '/conversations/support', {
    body: formData,
    token: getToken() ?? undefined,
  });
}

export async function fetchSupportTickets(status?: string): Promise<Conversation[]> {
  const q = status ? `?status=${encodeURIComponent(status)}` : '';
  const data = await get<{ conversations: LegacyAnyRecord[] }>(`/conversations/support${q}`, getToken() ?? undefined);
  return (data.conversations ?? []).map(normalizeConversation);
}

export async function updateTicketStatus(conversationId: string, ticket_status: string): Promise<Conversation> {
  const data = await patch<{ conversation: Conversation }>(
    `/conversations/${encodeURIComponent(conversationId)}/status`,
    { ticket_status },
    getToken() ?? undefined
  );
  return data.conversation;
}

export async function assignTicket(conversationId: string, operatorId: string | null): Promise<LegacyAny> {
  return patch(`/conversations/support/${encodeURIComponent(conversationId)}/assign`, { operator_id: operatorId }, getToken() ?? undefined);
}

export async function escalateTicketToAdmin(conversationId: string): Promise<LegacyAny> {
  return post(`/operator/support/${encodeURIComponent(conversationId)}/transfer`, {}, getToken() ?? undefined);
}

export async function updateTicketPriority(conversationId: string, priority: string): Promise<LegacyAny> {
  return patch(`/conversations/support/${encodeURIComponent(conversationId)}/priority`, { priority }, getToken() ?? undefined);
}

// ===================== Operator Panel =====================

export async function fetchOperatorStats(): Promise<{
  openTickets: number; myTickets: number; disputes: number;
  totalUsers: number; totalOrders: number; totalRevenue: number;
  monthRevenue: number; todayTickets: number; totalTickets: number; recentTickets: number;
}> {
  return get('/operator/stats', getToken() ?? undefined);
}

export async function fetchOperatorUsers(q?: string): Promise<LegacyAnyArray> {
  const params = q ? `?q=${encodeURIComponent(q)}` : '';
  const data = await get<{ users: LegacyAnyArray }>(`/operator/users${params}`, getToken() ?? undefined);
  return data.users ?? [];
}

export async function fetchOperatorUserDetail(userId: string): Promise<{
  user: LegacyAny; transactions: LegacyAnyArray; orders: LegacyAnyArray; auctions: LegacyAnyArray;
  sessions: LegacyAnyArray; notifications: LegacyAnyArray;
}> {
  return get(`/operator/users/${encodeURIComponent(userId)}`, getToken() ?? undefined);
}

export async function fetchOperatorDisputes(): Promise<LegacyAnyArray> {
  const data = await get<{ disputes: LegacyAnyArray }>('/operator/disputes', getToken() ?? undefined);
  return data.disputes ?? [];
}

export async function resolveOperatorDispute(
  orderId: string, args: { direction: 'to_seller' | 'to_buyer' | 'partial'; amount?: number; note?: string }
): Promise<LegacyAny> {
  return post(`/operator/disputes/${encodeURIComponent(orderId)}/resolve`, args, getToken() ?? undefined);
}

// ===================== Operator Auction Disputes =====================

export async function fetchOperatorAuctionDisputes(status?: string): Promise<LegacyAnyArray> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : '';
  const data = await get<{ disputes: LegacyAnyArray }>(`/operator/auction-disputes${qs}`, getToken() ?? undefined);
  return data.disputes ?? [];
}

export async function resolveOperatorAuctionDispute(
  disputeId: string, args: { direction: 'to_seller' | 'to_buyer'; resolution?: string }
): Promise<LegacyAny> {
  return post(`/operator/auction-disputes/${encodeURIComponent(disputeId)}/resolve`, args, getToken() ?? undefined);
}

export async function escalateAuctionDispute(disputeId: string, reason?: string): Promise<LegacyAny> {
  return post(`/operator/auction-disputes/${encodeURIComponent(disputeId)}/escalate`, { reason }, getToken() ?? undefined);
}

export async function assignAuctionDispute(disputeId: string): Promise<LegacyAny> {
  return post(`/operator/auction-disputes/${encodeURIComponent(disputeId)}/assign`, {}, getToken() ?? undefined);
}

export async function addAuctionDisputeNote(disputeId: string, note: string): Promise<LegacyAny> {
  return post(`/operator/auction-disputes/${encodeURIComponent(disputeId)}/note`, { note }, getToken() ?? undefined);
}

export async function fetchOperators(): Promise<{ id: string; name: string; email: string }[]> {
  const data = await get<{ operators: LegacyAnyArray }>('/operator/operators', getToken() ?? undefined);
  return data.operators ?? [];
}

// ===================== Quick Messages =====================

export interface QuickMessage {
  id: number;
  title: string;
  text: string;
  sort_order: number;
  is_active: boolean;
}

export async function fetchQuickMessages(): Promise<QuickMessage[]> {
  // Единый источник шаблонов для всех: и пользователей, и сотрудников.
  // Раньше чтение было только через /operator/quick-messages (роль
  // admin/operator), поэтому в чате обычного пользователя шаблоны
  // были недоступны.
  const data = await get<{ quickMessages: LegacyAnyArray }>('/quick-messages', getToken() ?? undefined);
  return data.quickMessages ?? [];
}

export async function createQuickMessage(title: string, text: string, sort_order = 0): Promise<QuickMessage> {
  const data = await post<{ quickMessage: QuickMessage }>('/operator/quick-messages', { title, text, sort_order }, getToken() ?? undefined);
  return data.quickMessage;
}

export async function updateQuickMessage(id: number, changes: Partial<Pick<QuickMessage, 'title' | 'text' | 'sort_order' | 'is_active'>>): Promise<QuickMessage> {
  const data = await patch<{ quickMessage: QuickMessage }>(`/operator/quick-messages/${id}`, changes, getToken() ?? undefined);
  return data.quickMessage;
}

export async function deleteQuickMessage(id: number): Promise<void> {
  await del(`/operator/quick-messages/${id}`, getToken() ?? undefined);
}

// ===================== Operator: User Management =====================

export async function banOperatorUser(userId: string, blocked: boolean, reason?: string): Promise<LegacyAny> {
  const data = await post<{ user: LegacyAny }>(`/operator/users/${encodeURIComponent(userId)}/ban`, { blocked, reason }, getToken() ?? undefined);
  return data.user;
}

export async function fetchOperatorUserListings(userId: string): Promise<LegacyAnyArray> {
  const data = await get<{ listings: LegacyAnyArray }>(`/operator/users/${encodeURIComponent(userId)}/listings`, getToken() ?? undefined);
  return data.listings ?? [];
}

export async function fetchOperatorUserReviews(userId: string): Promise<LegacyAnyArray> {
  const data = await get<{ reviews: LegacyAnyArray }>(`/operator/users/${encodeURIComponent(userId)}/reviews`, getToken() ?? undefined);
  return data.reviews ?? [];
}

export async function blockOperatorListing(listingId: string): Promise<LegacyAny> {
  return del(`/operator/listings/${encodeURIComponent(listingId)}`, getToken() ?? undefined);
}

export async function hideOperatorReview(reviewId: string): Promise<LegacyAny> {
  return del(`/operator/reviews/${encodeURIComponent(reviewId)}`, getToken() ?? undefined);
}

// ===================== Operator: Complaints =====================

export async function fetchOperatorComplaints(status?: string): Promise<LegacyAnyArray> {
  const qs = status && status !== 'all' ? `?status=${encodeURIComponent(status)}` : '';
  const data = await get<{ complaints: LegacyAnyArray }>(`/operator/complaints${qs}`, getToken() ?? undefined);
  return data.complaints ?? [];
}

export async function resolveOperatorComplaint(complaintId: string, action: string, moderator_comment?: string): Promise<LegacyAny> {
  return post(`/operator/complaints/${encodeURIComponent(complaintId)}/resolve`, { action, moderator_comment }, getToken() ?? undefined);
}

export async function fetchOperatorReviewComplaints(status?: string): Promise<LegacyAnyArray> {
  const qs = status && status !== 'all' ? `?status=${encodeURIComponent(status)}` : '';
  const data = await get<{ complaints: LegacyAnyArray }>(`/operator/review-complaints${qs}`, getToken() ?? undefined);
  return data.complaints ?? [];
}

export async function resolveOperatorReviewComplaint(complaintId: string, decision: 'keep' | 'hide' | 'delete'): Promise<LegacyAny> {
  return post(`/operator/review-complaints/${encodeURIComponent(complaintId)}/resolve`, { decision }, getToken() ?? undefined);
}

// ===================== Operator: Ticket Actions =====================

export async function assignTicketToMe(conversationId: string): Promise<LegacyAny> {
  return post(`/operator/support/${encodeURIComponent(conversationId)}/assign`, {}, getToken() ?? undefined);
}

export async function closeTicket(conversationId: string): Promise<LegacyAny> {
  return post(`/operator/support/${encodeURIComponent(conversationId)}/close`, {}, getToken() ?? undefined);
}

// ===================== Complaints (user-facing) =====================

export async function createComplaintExtended(payload: ComplaintPayload): Promise<LegacyAny> {
  return post('/complaints', payload, getToken() ?? undefined);
}

/**
 * Универсальное решение по жалобе. Используется и оператором, и админом —
 * оба проходят одну проверку isStaff на сервере.
 */
export async function resolveComplaint(
  complaintId: string,
  action: string,
  moderator_comment?: string
): Promise<LegacyAny> {
  return resolveOperatorComplaint(complaintId, action, moderator_comment);
}

// ===================== Admin Quick Messages =====================

export async function fetchAdminQuickMessages(): Promise<QuickMessage[]> {
  const data = await get<{ quickMessages: LegacyAnyArray }>('/admin/quick-messages', getToken() ?? undefined);
  return data.quickMessages ?? [];
}

export async function createAdminQuickMessage(title: string, text: string, sort_order = 0): Promise<QuickMessage> {
  const data = await post<{ quickMessage: QuickMessage }>('/admin/quick-messages', { title, text, sort_order }, getToken() ?? undefined);
  return data.quickMessage;
}

export async function updateAdminQuickMessage(id: number, changes: Partial<Pick<QuickMessage, 'title' | 'text' | 'sort_order' | 'is_active'>>): Promise<QuickMessage> {
  const data = await patch<{ quickMessage: QuickMessage }>(`/admin/quick-messages/${id}`, changes, getToken() ?? undefined);
  return data.quickMessage;
}

export async function deleteAdminQuickMessage(id: number): Promise<void> {
  await del(`/admin/quick-messages/${id}`, getToken() ?? undefined);
}

// ===================== Notifications =====================

export async function fetchUnreadCount(): Promise<number> {
  const data = await get<{ count: number }>('/notifications/unread-count', getToken() ?? undefined);
  return data.count ?? 0;
}

export async function fetchNotifications(limit = 50, offset = 0): Promise<{ notifications: Notification[]; unread: number }> {
  return get(`/notifications?limit=${limit}&offset=${offset}`, getToken() ?? undefined);
}

export async function markNotificationRead(id: string): Promise<void> {
  await post(`/notifications/${encodeURIComponent(id)}/read`, undefined, getToken() ?? undefined);
}

export async function markAllNotificationsRead(): Promise<void> {
  await post('/notifications/read-all', undefined, getToken() ?? undefined);
}

export async function fetchNotificationSettings(): Promise<NotificationSettings> {
  const data = await get<{ settings: NotificationSettings }>('/notifications/settings', getToken() ?? undefined);
  return data.settings;
}

export async function updateNotificationSettings(settings: Partial<NotificationSettings>): Promise<NotificationSettings> {
  const data = await put<{ settings: NotificationSettings }>('/notifications/settings', settings, getToken() ?? undefined);
  return data.settings;
}

export async function fetchAdminNotificationSettings(): Promise<AdminNotificationSettings> {
  const data = await get<{ settings: AdminNotificationSettings }>('/notifications/admin-settings', getToken() ?? undefined);
  return data.settings;
}

export async function updateAdminNotificationSettings(settings: Partial<AdminNotificationSettings>): Promise<AdminNotificationSettings> {
  const data = await put<{ settings: AdminNotificationSettings }>('/notifications/admin-settings', settings, getToken() ?? undefined);
  return data.settings;
}

// ===================== Admin: Broadcast notifications =====================

export async function fetchAdminBroadcastLogs(): Promise<{ id: number; title: string; body: string; type: string; sent_count: number; created_at: string }[]> {
  const data = await get<{ logs: LegacyAnyArray }>('/notifications/admin/logs', getToken() ?? undefined);
  return data.logs ?? [];
}

export async function sendAdminBroadcast(title: string, body: string, type = 'info'): Promise<{ sent: number }> {
  const data = await post<{ sent: number }>('/notifications/admin/send', { title, body, type }, getToken() ?? undefined);
  return data;
}

// ===================== Companies =====================

export interface FetchCompaniesOptions {
  limit?: number;
  orderBy?: string;
  ascending?: boolean;
}

export async function fetchCompanies(opts: FetchCompaniesOptions = {}): Promise<Company[]> {
  const limit = opts.limit ?? 8;
  const params = new URLSearchParams();
  params.set('limit', String(limit));
  if (opts.orderBy === 'created_at') params.set('sort', 'created_at');
  else params.set('sort', 'rating');
  const data = await get<{ companies: Company[] }>(`/companies?${params.toString()}`);
  return data.companies ?? [];
}

export async function fetchFeaturedCompanies(limit = 8): Promise<Company[]> {
  return fetchCompanies({ limit, orderBy: 'rating', ascending: false });
}

export async function fetchNewCompanies(limit = 8): Promise<Company[]> {
  return fetchCompanies({ limit, orderBy: 'created_at', ascending: false });
}

export async function fetchCompanyBySlug(slug: string): Promise<Company | null> {
  try {
    const data = await apiRequest<{ company: Company }>('GET', `/companies/${encodeURIComponent(slug)}`, {
      notifyOnError: false,
      retries: 2,
    });
    return data?.company ?? null;
  } catch (error) {
    const status = (error as LegacyAny)?.status as number | undefined;
    if (status === 404) return null;
    throw error;
  }
}

export async function fetchUserCompany(): Promise<Company | null> {
  // Auth-scoped: returns the current user's companies.
  const data = await get<{ companies: Company[] }>('/companies/by-user', getToken() ?? undefined);
  return data?.companies?.[0] ?? null;
}

/** Компании, где пользователь — владелец ИЛИ модератор (GET /api/companies/my). */
export async function fetchMyCompanies(): Promise<MyCompany[]> {
  const data = await get<{ companies: MyCompany[] }>('/companies/my', getToken() ?? undefined);
  return data?.companies ?? [];
}

/** Есть ли у пользователя компания (владелец или модератор) — для кнопки «Управление компанией». */
export async function hasAnyCompany(): Promise<boolean> {
  try {
    const companies = await fetchMyCompanies();
    return companies.length > 0;
  } catch {
    // Fallback на другой эндпоинт допустим, но финальная ошибка должна быть
    // видна вызывающему — тихий false маскировал 429/5xx как «компании нет».
    const c = await fetchUserCompany();
    return !!c;
  }
}

export async function fetchAllCompaniesForFilter(): Promise<Company[]> {
  const data = await get<{ companies: Company[] }>('/companies/all');
  return data.companies ?? [];
}

export async function createCompany(payload: LegacyAnyRecord): Promise<Company> {
  const data = await post<{ company: Company }>('/companies', payload, getToken() ?? undefined);
  return data.company;
}

export async function updateCompany(id: string, payload: LegacyAnyRecord): Promise<Company> {
  const data = await patch<{ company: Company }>(`/companies/${encodeURIComponent(id)}`, payload, getToken() ?? undefined);
  return data.company;
}

export async function deleteCompany(id: string): Promise<void> {
  await del(`/companies/${encodeURIComponent(id)}`, getToken() ?? undefined);
}

// ===================== Shop / storefront (migration 102) =====================
// Новые роуты появляются вместе с миграцией 102. До тех пор все чтения
// возвращают пустые значения и НЕ показывают toast — страницы магазина
// продолжают работать на старых эндпоинтах (/listings/company/:id).

function asObject(value: unknown): LegacyAnyRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as LegacyAnyRecord
    : null;
}

function normalizeCompanyCategory(
  row: LegacyAnyRecord,
  companyId: string,
  index = 0,
): CompanyCategory {
  return {
    id: String(row.id ?? row.category_id ?? ''),
    company_id: String(row.company_id ?? companyId),
    name: String(row.name ?? row.title ?? ''),
    slug: row.slug != null ? String(row.slug) : null,
    sort_order: Number.isFinite(Number(row.sort_order)) ? Number(row.sort_order) : index,
    products_count: Number(row.products_count ?? row.products ?? row.listings_count ?? 0) || 0,
    created_at: row.created_at ? String(row.created_at) : '',
    updated_at: row.updated_at ? String(row.updated_at) : '',
  };
}

/** GET /api/companies/:id/categories — внутренние категории витрины. */
export async function fetchCompanyCategories(companyId: string): Promise<CompanyCategory[]> {
  try {
    const data = await apiRequest<LegacyAny>('GET', `/companies/${encodeURIComponent(companyId)}/categories`, {
      token: getToken() ?? undefined,
      notifyOnError: false,
      retries: 0,
    });
    const raw = Array.isArray(data) ? data : (asObject(data)?.categories ?? []);
    if (!Array.isArray(raw)) return [];
    return raw
      .map((item, index) => normalizeCompanyCategory(asObject(item) ?? {}, companyId, index))
      .filter((c) => c.id && c.name)
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  } catch {
    return [];
  }
}

export async function createCompanyCategory(companyId: string, name: string): Promise<CompanyCategory> {
  const data = await apiRequest<LegacyAny>('POST', `/companies/${encodeURIComponent(companyId)}/categories`, {
    body: { name: name.trim() },
    token: getToken() ?? undefined,
    notifyOnError: false,
    retries: 0,
  });
  return normalizeCompanyCategory(asObject(data)?.category ?? asObject(data) ?? {}, companyId);
}

export async function updateCompanyCategory(
  companyId: string,
  categoryId: string,
  payload: { name?: string; sort_order?: number },
): Promise<CompanyCategory> {
  const data = await apiRequest<LegacyAny>(
    'PATCH',
    `/companies/${encodeURIComponent(companyId)}/categories/${encodeURIComponent(categoryId)}`,
    { body: payload, token: getToken() ?? undefined, notifyOnError: false, retries: 0 },
  );
  return normalizeCompanyCategory(asObject(data)?.category ?? asObject(data) ?? {}, companyId);
}

export async function deleteCompanyCategory(companyId: string, categoryId: string): Promise<void> {
  await apiRequest<void>(
    'DELETE',
    `/companies/${encodeURIComponent(companyId)}/categories/${encodeURIComponent(categoryId)}`,
    { token: getToken() ?? undefined, notifyOnError: false, retries: 0 },
  );
}

/**
 * Сохранение порядка категорий. Сначала пробуем batch-роут, затем —
 * последовательные PATCH sort_order (совместимость с разными вариантами
 * бэкенда). Успешным считаем хотя бы один применённый запрос.
 */
export async function reorderCompanyCategories(companyId: string, orderedIds: string[]): Promise<void> {
  const token = getToken() ?? undefined;
  try {
    await apiRequest<void>('PUT', `/companies/${encodeURIComponent(companyId)}/categories/reorder`, {
      body: { ids: orderedIds, sort_order: orderedIds },
      token,
      notifyOnError: false,
      retries: 0,
    });
    return;
  } catch {
    // Fallback ниже.
  }
  const results = await Promise.allSettled(orderedIds.map((id, index) =>
    apiRequest<void>(
      'PATCH',
      `/companies/${encodeURIComponent(companyId)}/categories/${encodeURIComponent(id)}`,
      { body: { sort_order: index }, token, notifyOnError: false, retries: 0 },
    ),
  ));
  if (!results.some((r) => r.status === 'fulfilled')) {
    throw new Error('Не удалось изменить порядок категорий');
  }
}

export interface FetchCompanyProductsOptions {
  category?: string | null;
  search?: string;
  sort?: string;
  limit?: number;
}

/** GET /api/companies/:id/products?category=&search=&sort= — товары витрины. */
export async function fetchCompanyProducts(
  companyId: string,
  opts: FetchCompanyProductsOptions = {},
): Promise<{ listings: Listing[]; total: number }> {
  const params = new URLSearchParams();
  if (opts.category) params.set('category', opts.category);
  if (opts.search?.trim()) params.set('search', opts.search.trim());
  if (opts.sort) params.set('sort', opts.sort);
  if (opts.limit) params.set('limit', String(opts.limit));
  const query = params.toString();
  try {
    const data = await apiRequest<LegacyAny>(
      'GET',
      `/companies/${encodeURIComponent(companyId)}/products${query ? `?${query}` : ''}`,
      { token: getToken() ?? undefined, notifyOnError: false, retries: 0 },
    );
    const raw = Array.isArray(data)
      ? data
      : (asObject(data)?.listings ?? asObject(data)?.products ?? []);
    const listings = (Array.isArray(raw) ? raw : [])
      .map((row) => asObject(row))
      .filter((row): row is LegacyAnyRecord => !!row && !!row.id)
      .map((row) => normalizeListing(row));
    const total = Number(asObject(data)?.total ?? listings.length);
    return { listings, total: Number.isFinite(total) ? total : listings.length };
  } catch {
    return { listings: [], total: 0 };
  }
}

/** PATCH /api/listings/:id/company-category — назначение категории магазина. */
export async function setListingCompanyCategory(
  listingId: string,
  companyCategoryId: string | null,
): Promise<void> {
  await apiRequest<void>('PATCH', `/listings/${encodeURIComponent(listingId)}/company-category`, {
    body: { company_category_id: companyCategoryId },
    token: getToken() ?? undefined,
    notifyOnError: false,
    retries: 0,
  });
}

/** GET /api/companies/:id/shop — дополнительные данные витрины. */
export async function fetchCompanyShopInfo(companyId: string): Promise<CompanyShopInfo> {
  try {
    const data = await apiRequest<LegacyAny>('GET', `/companies/${encodeURIComponent(companyId)}/shop`, {
      token: getToken() ?? undefined,
      notifyOnError: false,
      retries: 0,
    });
    const raw = asObject(data)?.shop ?? asObject(data)?.company ?? data;
    const object = asObject(raw);
    if (!object) return {};
    // null/undefined не должны затирать уже загруженные поля компании.
    return Object.fromEntries(
      Object.entries(object).filter(([, value]) => value != null),
    ) as CompanyShopInfo;
  } catch {
    return {};
  }
}

// ===================== Subscriptions =====================

export async function fetchCompanySubscriberCount(companyId: string): Promise<number> {
  try {
    const data = await apiRequest<{ count: number }>(
      'GET',
      `/companies/${encodeURIComponent(companyId)}/subscribers/count`,
      { notifyOnError: false, retries: 1 },
    );
    return data?.count ?? 0;
  } catch {
    return 0;
  }
}

export async function isSubscribed(companyId: string): Promise<boolean> {
  try {
    const data = await apiRequest<{ subscribed: boolean }>(
      'GET',
      `/companies/${encodeURIComponent(companyId)}/subscribe/check`,
      { token: getToken() ?? undefined, notifyOnError: false, retries: 0 },
    );
    return !!data?.subscribed;
  } catch {
    return false;
  }
}

export async function toggleSubscribe(companyId: string, subscribe: boolean): Promise<void> {
  const path = `/companies/${encodeURIComponent(companyId)}/subscribe`;
  if (subscribe) {
    await post(path, undefined, getToken() ?? undefined);
  } else {
    await del(path, getToken() ?? undefined);
  }
}

// ===================== Stories =====================

export async function fetchCompanyStories(companyId: string): Promise<CompanyStory[]> {
  try {
    const data = await apiRequest<{ stories: LegacyAnyRecord[] }>(
      'GET',
      `/companies/${encodeURIComponent(companyId)}/stories`,
      { notifyOnError: false, retries: 1 },
    );
    return (data.stories ?? []).map(normalizeStory);
  } catch {
    return [];
  }
}

export async function fetchAllActiveStories(): Promise<CompanyStory[]> {
  const data = await get<{ stories: LegacyAnyRecord[] }>('/stories');
  return (data.stories ?? []).map(normalizeStory);
}

export interface CreateStoryResult {
  story: CompanyStory;
  balance: number;
  charged: number;
  free_remaining: number;
}

export async function createStory(companyId: string, payload: LegacyAnyRecord): Promise<CreateStoryResult> {
  const data = await post<CreateStoryResult>(`/companies/${encodeURIComponent(companyId)}/stories`, payload, getToken() ?? undefined);
  return data;
}

export async function deleteStory(storyId: string): Promise<void> {
  await del(`/stories/${encodeURIComponent(storyId)}`, getToken() ?? undefined);
}

/**
 * Начать личный диалог по товару (как кнопка «Написать» в карточке объявления).
 * Возвращает id диалога — на него и ведём переход.
 */
export async function startProductConversation(
  listingId: string,
  sellerId: string
): Promise<string> {
  const data = await post<{ conversation: { id: string } }>(
    '/conversations',
    { listing_id: listingId, seller_id: sellerId },
    getToken() ?? undefined
  );
  return data.conversation.id;
}

// ===================== Лента шопсов =====================

export type ShopsFeedTab = 'foryou' | 'following';

export interface FetchShopsFeedParams {
  tab?: ShopsFeedTab;
  city?: string;
  categoryId?: string;
  /** Город зрителя (localStorage.selected_city) — буст «рядом со мной». */
  viewerCity?: string;
  /** Смещение в ленте (сервер отдаёт next_offset вместе со страницей). */
  offset?: number;
  /** Размер страницы. Сервер ограничивает 1..20, по умолчанию 10. */
  limit?: number;
}

/** Страница ленты шопсов — с флагами для бесконечной прокрутки. */
export interface ShopsFeedPage {
  items: ShopFeedItem[];
  hasMore: boolean;
  nextOffset: number;
}

/** GET /api/stories/shops/feed — лента для вертикального просмотра шопсов. */
export async function fetchShopsFeed(
  params: FetchShopsFeedParams = {}
): Promise<ShopsFeedPage> {
  const sp = new URLSearchParams();
  sp.set('tab', params.tab ?? 'foryou');
  sp.set('limit', String(params.limit ?? 10));
  if (params.offset) sp.set('offset', String(params.offset));
  if (params.city) sp.set('city', params.city);
  if (params.categoryId) sp.set('category_id', params.categoryId);
  if (params.viewerCity) sp.set('viewer_city', params.viewerCity);
  const data = await get<{
    stories?: ShopFeedItem[];
    has_more?: boolean;
    next_offset?: number;
  }>(`/stories/shops/feed?${sp.toString()}`);
  const items = data.stories ?? [];
  const offset = params.offset ?? 0;
  return {
    items,
    hasMore: !!data.has_more,
    nextOffset:
      typeof data.next_offset === 'number' ? data.next_offset : offset + items.length,
  };
}

/** GET /api/stories/quota — остаток бесплатных шопсов и цена. */
export async function fetchStoryQuota(): Promise<{
  free_limit: number;
  free_used: number;
  free_remaining: number;
  price: number;
}> {
  return get('/stories/quota', getToken() ?? undefined);
}

/** Подписаться на магазин. */
export async function subscribeCompany(companyId: string): Promise<void> {
  await post(`/companies/${encodeURIComponent(companyId)}/subscribe`, {}, getToken() ?? undefined);
}

/** Отписаться от магазина. */
export async function unsubscribeCompany(companyId: string): Promise<void> {
  await del(`/companies/${encodeURIComponent(companyId)}/subscribe`, getToken() ?? undefined);
}

/** Подписаться на пользователя (продавца). */
export async function subscribeUser(userId: string): Promise<{ subscribed: boolean; subscribers_count: number }> {
  return post(`/profiles/${encodeURIComponent(userId)}/subscribe`, {}, getToken() ?? undefined);
}

/** Отписаться от пользователя. */
export async function unsubscribeUser(userId: string): Promise<{ subscribed: boolean; subscribers_count: number }> {
  return del(`/profiles/${encodeURIComponent(userId)}/subscribe`, getToken() ?? undefined);
}

// ===================== Posts =====================

export async function fetchCompanyPosts(companyId: string): Promise<CompanyPost[]> {
  try {
    const data = await apiRequest<{ posts: CompanyPost[] }>(
      'GET',
      `/companies/${encodeURIComponent(companyId)}/posts`,
      { notifyOnError: false, retries: 1 },
    );
    return data.posts ?? [];
  } catch {
    return [];
  }
}

export async function createPost(companyId: string, payload: LegacyAnyRecord): Promise<CompanyPost> {
  const data = await post<{ post: CompanyPost }>(`/companies/${encodeURIComponent(companyId)}/posts`, payload, getToken() ?? undefined);
  return data.post;
}

export async function updatePost(companyId: string, postId: string, payload: LegacyAnyRecord): Promise<CompanyPost> {
  const data = await patch<{ post: CompanyPost }>(
    `/companies/${encodeURIComponent(companyId)}/posts/${encodeURIComponent(postId)}`,
    payload,
    getToken() ?? undefined
  );
  return data.post;
}

export async function togglePostPin(companyId: string, postId: string): Promise<CompanyPost> {
  const data = await patch<{ post: CompanyPost }>(
    `/companies/${encodeURIComponent(companyId)}/posts/${encodeURIComponent(postId)}/pin`,
    undefined,
    getToken() ?? undefined
  );
  return data.post;
}

export async function deletePost(companyId: string, postId: string): Promise<void> {
  await del(`/companies/${encodeURIComponent(companyId)}/posts/${encodeURIComponent(postId)}`, getToken() ?? undefined);
}

// ===================== Promotion apply =====================

export async function applyPromotion(listingId: string, promotionId: string): Promise<void> {
  await post(
    `/listings/${encodeURIComponent(listingId)}/promote`,
    { promotion_id: promotionId },
    getToken() ?? undefined
  );
}

// ===================== Admin =====================

export interface AdminDashboard {
  total_users: number;
  business_users: number;
  total_listings: number;
  pending_listings: number;
  active_listings: number;
  total_companies: number;
  total_conversations: number;
  total_messages: number;
}

export async function fetchAdminDashboard(): Promise<AdminDashboard> {
  const data = await get<{ dashboard: AdminDashboard }>('/admin/dashboard', getToken() ?? undefined);
  return data.dashboard;
}

export interface AdminStats {
  onlineNow: number;
  waiting: { pendingOrders: number; pendingListings: number; openDisputes: number };
  registrations: { today: number; week: number; month: number };
  transactionsWeek: { count: number; sum: number };
  listingsByStatus: { active: number; moderation: number; blocked: number; completed: number };
  complaints: { open: number; total: number };
  reviews: { total: number; avgRating: number };
  pendingListingsList: {
    id: string;
    title: string;
    created_at: string;
    is_shop_product?: boolean;
    video_url?: string | null;
    story_media_url?: string | null;
  }[];
  openDisputesList: { id: string; order_id: string; reason: string; order_title: string | null }[];
  /** Безопасные сделки включены (по умолчанию выключены — споры не показываем). */
  safeDealsEnabled?: boolean;
}

export async function fetchAdminStats(): Promise<AdminStats> {
  return get<AdminStats>('/admin/stats', getToken() ?? undefined);
}

export async function fetchAdminUsers(): Promise<Profile[]> {
  const data = await get<{ users: Profile[] }>('/admin/users', getToken() ?? undefined);
  return data.users ?? [];
}

export async function updateAdminUser(id: string, payload: { role?: string; is_blocked?: boolean; verified?: boolean; phone_verified?: boolean }): Promise<Profile> {
  const data = await patch<{ user: Profile }>(`/admin/users/${encodeURIComponent(id)}`, payload, getToken() ?? undefined);
  return data.user;
}

export interface CreateAdminUserPayload {
  email: string;
  password: string;
  name?: string;
  phone?: string;
  role: UserRole;
}

/** Быстрое создание аккаунта из админки (сотрудник поддержки, админ и др.). */
export async function createAdminUser(payload: CreateAdminUserPayload): Promise<Profile> {
  const data = await post<{ user: Profile }>('/admin/users', payload, getToken() ?? undefined);
  return data.user;
}

/** Admin listings return flat rows; rebuild nested profiles/categories for the UI. */
function normalizeAdminListing(row: LegacyAnyRecord): Listing {
  return {
    id: row.id,
    title: row.title,
    slug: row.slug,
    description: row.description,
    price: row.price,
    currency: row.currency,
    category_id: row.category_id ?? null,
    city: row.city,
    district: row.district ?? null,
    images: Array.isArray(row.images) ? row.images : [],
    status: row.status,
    user_id: row.user_id,
    phone: row.phone ?? null,
    hide_phone: !!row.hide_phone,
    views_count: row.views_count ?? 0,
    condition: row.condition ?? '',
    is_featured: !!row.is_featured,
    featured_until: row.featured_until ?? null,
    is_highlighted: !!row.is_highlighted,
    highlighted_until: row.highlighted_until ?? null,
    is_urgent: !!row.is_urgent,
    urgent_until: row.urgent_until ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    company_id: row.company_id ?? null,
    profiles: row.user_name
      ? ({ id: row.user_id, name: row.user_name, email: '', phone: '', role: 'user', business_name: null, business_logo: null, business_description: null, is_blocked: false, created_at: '' } as Profile)
      : undefined,
    categories: row.category_name
      ? ({ id: row.category_id, name: row.category_name, slug: '', icon: 'Tag', parent_id: null, sort_order: 0, is_active: true, created_at: '' } as Category)
      : undefined,
  } as Listing;
}

export async function fetchAdminListings(): Promise<Listing[]> {
  const data = await get<{ listings: LegacyAnyRecord[] }>('/admin/listings', getToken() ?? undefined);
  return (data.listings ?? []).map(normalizeAdminListing);
}

export async function updateAdminListingStatus(id: string, status: string): Promise<void> {
  await patch(`/admin/listings/${encodeURIComponent(id)}`, { status }, getToken() ?? undefined);
}

export async function deleteAdminListing(id: string): Promise<void> {
  await del(`/admin/listings/${encodeURIComponent(id)}`, getToken() ?? undefined);
}

export async function fetchAdminCompanies(): Promise<Company[]> {
  const data = await get<{ companies: Company[] }>('/admin/companies', getToken() ?? undefined);
  return data.companies ?? [];
}

export async function fetchAdminPendingCompanies(): Promise<Company[]> {
  const data = await get<{ companies: Company[] }>('/admin/companies/pending', getToken() ?? undefined);
  return data.companies ?? [];
}

export async function updateAdminCompany(id: string, payload: { is_active?: boolean; is_verified?: boolean; is_recommended?: boolean; status?: string; inn?: string; name?: string; description?: string; phone?: string; email?: string; website?: string; address?: string }): Promise<void> {
  await patch(`/admin/companies/${encodeURIComponent(id)}`, payload, getToken() ?? undefined);
}

export async function deleteAdminCompany(id: string): Promise<void> {
  await del(`/admin/companies/${encodeURIComponent(id)}`, getToken() ?? undefined);
}

export async function updateAdminCompanyFull(id: string, payload: LegacyAnyRecord): Promise<void> {
  await patch(`/admin/companies/${encodeURIComponent(id)}`, payload, getToken() ?? undefined);
}

// ===================== Admin: categories CRUD =====================

export async function createCategory(payload: LegacyAnyRecord): Promise<Category> {
  const data = await post<{ category: Category }>('/categories', payload, getToken() ?? undefined);
  return data.category;
}

export async function updateCategory(id: string, payload: LegacyAnyRecord): Promise<Category> {
  const data = await patch<{ category: Category }>(`/categories/${encodeURIComponent(id)}`, payload, getToken() ?? undefined);
  return data.category;
}

export async function deleteCategory(id: string): Promise<void> {
  await del(`/categories/${encodeURIComponent(id)}`, getToken() ?? undefined);
}

// ===================== Admin: settings =====================

export async function updateSettings(payload: LegacyAnyRecord): Promise<SiteSettings> {
  const data = await patch<{ settings: SiteSettings }>('/settings', payload, getToken() ?? undefined);
  return data.settings;
}

// Отправка тестового письма из админки (POST /api/settings/test-mail).
export async function sendTestMail(email: string): Promise<void> {
  await post<{ message: string }>('/settings/test-mail', { email }, getToken() ?? undefined);
}

// ===================== Admin: parser =====================

export interface ParserSettings {
  id: number;
  source_url: string;
  source_categories: string[];
  source_cities: string[];
  category_mapping: Record<string, string>;
  city_publish_filter: Record<string, string>;
  listings_per_hour: number;
  max_per_day: number;
  time_start: string;
  time_end: string;
  delay_min_sec: number;
  delay_max_sec: number;
  proxies: string[];
  captcha_service: string;
  captcha_api_key: string;
  new_listing_status: string;
  is_enabled: boolean;
  status: string;
  processed_today: number;
  last_run_at: string | null;
  last_error: string;
  last_error_at: string | null;
  updated_at: string;
}

export interface ParserLog {
  id: number;
  level: string;
  message: string;
  meta: LegacyAny;
  created_at: string;
}

export async function fetchParserSettings(): Promise<ParserSettings> {
  const data = await get<{ settings: ParserSettings }>('/parser/settings', getToken() ?? undefined);
  return data.settings;
}

export async function saveParserSettings(payload: Partial<ParserSettings>): Promise<ParserSettings> {
  const data = await apiRequest<{ settings: ParserSettings }>('PUT', '/parser/settings', {
    body: payload,
    token: getToken() ?? undefined,
  });
  return data.settings;
}

export async function toggleParser(enabled: boolean): Promise<ParserSettings> {
  const data = await patch<{ settings: ParserSettings }>('/parser/enabled', { is_enabled: enabled }, getToken() ?? undefined);
  return data.settings;
}

export async function runParserNow(): Promise<void> {
  await post('/parser/run', {}, getToken() ?? undefined);
}

export async function stopParser(): Promise<void> {
  await post('/parser/stop', {}, getToken() ?? undefined);
}

export async function fetchParserStatus(): Promise<LegacyAny> {
  const data = await get<{ status: LegacyAny }>('/parser/status', getToken() ?? undefined);
  return data.status;
}

export async function fetchParserLogs(level?: string): Promise<ParserLog[]> {
  const q = level && level !== 'all' ? `?level=${encodeURIComponent(level)}` : '';
  const data = await get<{ logs: ParserLog[] }>(`/parser/logs${q}`, getToken() ?? undefined);
  return data.logs ?? [];
}

export async function fetchParserStats(days = 7): Promise<LegacyAnyArray> {
  const data = await get<{ stats: LegacyAnyArray }>(`/parser/stats?days=${days}`, getToken() ?? undefined);
  return data.stats ?? [];
}

export async function fetchParserImported(): Promise<LegacyAnyArray> {
  const data = await get<{ imported: LegacyAnyArray }>('/parser/imported', getToken() ?? undefined);
  return data.imported ?? [];
}

export async function fetchParserAccounts(): Promise<LegacyAnyArray> {
  const data = await get<{ accounts: LegacyAnyArray }>('/parser/accounts', getToken() ?? undefined);
  return data.accounts ?? [];
}

// ===================== Admin: regions & cities =====================

export interface Region {
  id: string;
  name: string;
  slug: string;
  sort_order: number;
  is_active: boolean;
  cities: City[];
}

export interface City {
  id: string;
  name: string;
  slug: string;
  region_id?: string;
  is_active: boolean;
}

export async function fetchAdminRegions(): Promise<Region[]> {
  const data = await get<{ regions: Region[] }>('/admin/regions', getToken() ?? undefined);
  return data.regions ?? [];
}

export async function createRegion(name: string): Promise<Region> {
  const data = await post<{ region: Region }>('/admin/regions', { name }, getToken() ?? undefined);
  return data.region;
}

export async function updateAdminRegion(id: string, payload: Partial<Region>): Promise<Region> {
  const data = await patch<{ region: Region }>(`/admin/regions/${encodeURIComponent(id)}`, payload, getToken() ?? undefined);
  return data.region;
}

export async function deleteAdminRegion(id: string): Promise<void> {
  await del(`/admin/regions/${encodeURIComponent(id)}`, getToken() ?? undefined);
}

export async function createCity(regionId: string, name: string): Promise<City> {
  const data = await post<{ city: City }>('/admin/cities', { region_id: regionId, name }, getToken() ?? undefined);
  return data.city;
}

export async function updateAdminCity(id: string, payload: Partial<City>): Promise<City> {
  const data = await patch<{ city: City }>(`/admin/cities/${encodeURIComponent(id)}`, payload, getToken() ?? undefined);
  return data.city;
}

export async function deleteAdminCity(id: string): Promise<void> {
  await del(`/admin/cities/${encodeURIComponent(id)}`, getToken() ?? undefined);
}

// ===================== Public geography (regions & cities) =====================

// Public endpoint (no auth) used by header, search filters and listing creation.
export async function fetchGeography(): Promise<Region[]> {
  const data = await get<{ regions: Region[] }>('/geography');
  return data.regions ?? [];
}

// All active cities flattened (helper for consumers).
export function flattenCities(regions: Region[]): City[] {
  const out: City[] = [];
  for (const r of regions) {
    for (const c of r.cities ?? []) {
      out.push({ ...c, region_id: r.id });
    }
  }
  return out;
}

// ===================== Payments =====================

export async function fetchActivePaymentProviders(): Promise<PaymentProvider[]> {
  const data = await get<{ providers: PaymentProvider[] }>('/payments/providers');
  return data.providers ?? [];
}

export async function fetchMyPaymentTransactions(): Promise<PaymentTransaction[]> {
  const data = await get<{ transactions: PaymentTransaction[] }>('/payments/transactions', getToken() ?? undefined);
  return data.transactions ?? [];
}

export async function initiateTopup(provider: string, amount: number, currency = 'RUB') {
  return post('/payments/topup', { provider, amount, currency }, getToken() ?? undefined);
}

export async function fetchTbankKey(): Promise<{ terminalKey: string }> {
  return get('/payments/tbank-key', getToken() ?? undefined);
}

// ===================== Admin: Payment providers =====================

export async function fetchAdminPaymentProviders(): Promise<PaymentProvider[]> {
  const data = await get<{ providers: PaymentProvider[] }>('/admin/payment-providers', getToken() ?? undefined);
  return data.providers ?? [];
}

export async function createAdminPaymentProvider(payload: {
  code: string; name: string; enabled: boolean; test_mode: boolean; config: LegacyAnyRecord;
}): Promise<PaymentProvider> {
  const data = await post<{ provider: PaymentProvider }>('/admin/payment-providers', payload, getToken() ?? undefined);
  return data.provider;
}

export async function updateAdminPaymentProvider(id: string, payload: Partial<PaymentProvider>): Promise<PaymentProvider> {
  const data = await patch<{ provider: PaymentProvider }>(`/admin/payment-providers/${encodeURIComponent(id)}`, payload, getToken() ?? undefined);
  return data.provider;
}

export async function deleteAdminPaymentProvider(id: string): Promise<void> {
  await del(`/admin/payment-providers/${encodeURIComponent(id)}`, getToken() ?? undefined);
}


export async function adminManualTransfer(userId: string, amount: number, direction: 'topup' | 'withdrawal', comment?: string) {
  return post('/admin/payments/manual', { user_id: userId, amount, direction, comment }, getToken() ?? undefined);
}

// ===================== Complaints & Reviews =====================

export interface ComplaintPayload {
  reason: string;
  details?: string;
  target_type?: string;
  /** Объявление или товар. */
  listing_id?: string;
  message_id?: string;
  store_id?: string;
  story_id?: string;
  review_id?: string;
  target_user_id?: string;
  auction_id?: string;
  conversation_id?: string;
  story_reply_id?: string;
}

export async function createComplaint(payload: ComplaintPayload) {
  return post('/complaints', payload, getToken() ?? undefined);
}

export async function submitReview(orderId: string, rating: number, comment: string) {
  return post('/complaints/reviews', { order_id: orderId, rating, comment }, getToken() ?? undefined);
}

export async function fetchAdminPaymentTransactions(): Promise<PaymentTransaction[]> {
  const data = await get<{ transactions: PaymentTransaction[] }>('/admin/payments', getToken() ?? undefined);
  return data.transactions ?? [];
}

// ===================== Reviews (Этап 2) =====================

export type ReviewTargetType = 'user' | 'company' | 'listing';

export async function getReviews(targetType: ReviewTargetType, targetId: string): Promise<Review[]> {
  const data = await get<{ reviews: Review[] }>(
    `/reviews/${encodeURIComponent(targetType)}/${encodeURIComponent(targetId)}`
  );
  return data.reviews ?? [];
}

export async function createReview(payload: {
  target_type: ReviewTargetType;
  target_id: string;
  rating: number;
  comment?: string;
  title?: string;
}): Promise<Review> {
  const data = await post<{ review: Review }>('/reviews', payload, getToken() ?? undefined);
  return data.review;
}

export async function respondToReview(id: string, response: string): Promise<Review> {
  const data = await post<{ review: Review }>(
    `/reviews/${encodeURIComponent(id)}/respond`,
    { response },
    getToken() ?? undefined
  );
  return data.review;
}

export async function updateReview(
  id: string,
  payload: { rating?: number; title?: string; comment?: string }
): Promise<Review> {
  const data = await patch<{ review: Review }>(
    `/reviews/${encodeURIComponent(id)}`,
    payload,
    getToken() ?? undefined
  );
  return data.review;
}

export async function deleteReview(id: string): Promise<void> {
  await del(`/reviews/${encodeURIComponent(id)}`, getToken() ?? undefined);
}

export async function deleteReviewResponse(id: string): Promise<Review> {
  const data = await del<{ review: Review }>(
    `/reviews/${encodeURIComponent(id)}/respond`,
    getToken() ?? undefined
  );
  return data.review;
}

export async function complainReview(id: string, reason: string, comment?: string): Promise<ReviewComplaint> {
  const data = await post<{ complaint: ReviewComplaint }>(
    `/reviews/${encodeURIComponent(id)}/complain`,
    { reason, comment },
    getToken() ?? undefined
  );
  return data.complaint;
}

export async function getRatingAggregate(targetType: ReviewTargetType, targetId: string): Promise<RatingAggregate> {
  const data = await get<{ aggregate: RatingAggregate }>(
    `/reviews/${encodeURIComponent(targetType)}/${encodeURIComponent(targetId)}/aggregate`
  );
  return data.aggregate;
}


export async function getCompanyMembers(companyId: string): Promise<CompanyMember[]> {
  const data = await get<{ members: CompanyMember[] }>(
    `/companies/${encodeURIComponent(companyId)}/members`,
    getToken() ?? undefined
  );
  return data.members ?? [];
}

export interface CompanyInvite {
  id: string;
  company_id: string;
  email: string;
  user_id: string;
  code: string;
  role: 'owner' | 'moderator';
  expires_at: string;
  used_at: string | null;
  created_at: string;
  user_name?: string;
  user_email?: string | null;
}

/** POST /api/companies/:id/invites — пригласить по email, получить ссылку. */
export async function inviteCompanyMember(
  companyId: string,
  email: string,
  role: 'owner' | 'moderator' = 'moderator'
): Promise<{ invite: CompanyInvite; link: string }> {
  return post(
    `/companies/${encodeURIComponent(companyId)}/invites`,
    { email, role },
    getToken() ?? undefined
  );
}

/** GET /api/companies/:id/invites — список приглашений. */
export async function getCompanyInvites(companyId: string): Promise<CompanyInvite[]> {
  const data = await get<{ invites: CompanyInvite[] }>(
    `/companies/${encodeURIComponent(companyId)}/invites`,
    getToken() ?? undefined
  );
  return data.invites ?? [];
}

/** DELETE /api/companies/:id/invites/:inviteId — отозвать приглашение. */
export async function revokeCompanyInvite(companyId: string, inviteId: string): Promise<void> {
  await del(
    `/companies/${encodeURIComponent(companyId)}/invites/${encodeURIComponent(inviteId)}`,
    getToken() ?? undefined
  );
}

/** POST /api/companies/join/:code — вступить по ссылке из приглашения. */
export async function joinCompanyByCode(code: string): Promise<{ message: string; role?: string }> {
  return post(`/companies/join/${encodeURIComponent(code)}`, {}, getToken() ?? undefined);
}

export interface CompanyActivityEvent {
  kind: 'listing' | 'story' | 'post' | 'subscriber' | 'member';
  id: string;
  title?: string;
  status?: string;
  created_at: string;
  author_id?: string;
  author?: string | null;
}

/** GET /api/companies/:id/activity — лента активности компании. */
export async function fetchCompanyActivity(companyId: string): Promise<CompanyActivityEvent[]> {
  const data = await get<{ events: CompanyActivityEvent[] }>(
    `/companies/${encodeURIComponent(companyId)}/activity`,
    getToken() ?? undefined
  );
  return data.events ?? [];
}

export async function addCompanyMember(companyId: string, payload: {
  user_id: string;
  role?: 'owner' | 'moderator';
  can_manage_products?: boolean;
  can_manage_listings?: boolean;
  can_manage_orders?: boolean;
  can_manage_stories?: boolean;
  can_respond_reviews?: boolean;
  transfer_ownership?: boolean;
}): Promise<CompanyMember> {
  const data = await post<{ member: CompanyMember }>(
    `/companies/${encodeURIComponent(companyId)}/members`,
    payload,
    getToken() ?? undefined
  );
  return data.member;
}

export async function updateCompanyMember(companyId: string, memberId: string, payload: Partial<CompanyMember>): Promise<CompanyMember> {
  const data = await patch<{ member: CompanyMember }>(
    `/companies/${encodeURIComponent(companyId)}/members/${encodeURIComponent(memberId)}`,
    payload,
    getToken() ?? undefined
  );
  return data.member;
}

export async function removeCompanyMember(companyId: string, memberId: string): Promise<void> {
  await del(
    `/companies/${encodeURIComponent(companyId)}/members/${encodeURIComponent(memberId)}`,
    getToken() ?? undefined
  );
}

// ===================== Личные сторис (Этап 2) =====================

export async function getUserStories(): Promise<UserStory[]> {
  const data = await get<{ stories: UserStory[] }>('/stories/users');
  return data.stories ?? [];
}

export async function createUserStory(payload: {
  media_url: string;
  media_type: 'image' | 'video';
  caption?: string;
  expires_at?: string;
  size_mb?: number;
  duration_seconds?: number;
  cover_image?: string;
  listing_id?: string;
  /** Город для ленты шопсов (выбранный в шапке). */
  city?: string;
}): Promise<UserStory> {
  const data = await post<{ story: UserStory }>('/stories/users', payload, getToken() ?? undefined);
  return data.story;
}

export async function deleteUserStory(id: string): Promise<void> {
  await del(`/stories/users/${encodeURIComponent(id)}`, getToken() ?? undefined);
}

/**
 * Продлить личный шопс: +14 дней от текущего срока.
 *
 * Стоит 100 ₽ и НЕ расходует месячные бесплатные публикации — иначе
 * продление было бы способом обойти лимит. Баланс возвращается в
 * ответе, чтобы обновить кошелёк без лишнего запроса.
 */
export async function extendUserStory(id: string): Promise<{
  story: UserStory;
  balance: number;
  charged: number;
  extended_days: number;
}> {
  return post(`/stories/users/${encodeURIComponent(id)}/extend`, {}, getToken() ?? undefined);
}

/**
 * Пометить шопс компании «Нет в наличии» или вернуть товар.
 *
 * Требует права can_manage_stories. Сервер ответит 400, если у шопса
 * нет привязанного товара: помечать тогда нечего.
 */
export async function setCompanyShopOutOfStock(
  companyId: string,
  storyId: string,
  isOutOfStock: boolean,
): Promise<void> {
  await patch(
    `/companies/${encodeURIComponent(companyId)}/stories/${encodeURIComponent(storyId)}/availability`,
    { is_out_of_stock: isOutOfStock },
    getToken() ?? undefined,
  );
}

export async function incrementUserStoryViews(storyId: string): Promise<number> {
  const data = await post<{ views: number }>(`/stories/users/${encodeURIComponent(storyId)}/views`, undefined, getToken() ?? undefined);
  return data.views ?? 0;
}

export async function getStoryInfo(): Promise<{ free_limit: number; free_used: number; free_remaining: number; price_after_free: number }> {
  return get('/services/story-info', getToken() ?? undefined);
}

// ===================== Story Likes & Replies =====================

export async function toggleStoryLike(type: 'user' | 'company', storyId: string): Promise<{ liked: boolean }> {
  return post(`/stories/${type}/${encodeURIComponent(storyId)}/like`, undefined, getToken() ?? undefined);
}

export async function getStoryLikes(type: 'user' | 'company', storyId: string): Promise<{ count: number; liked: boolean }> {
  return get(`/stories/${type}/${encodeURIComponent(storyId)}/likes`, getToken() ?? undefined);
}

export interface StoryReply {
  id: string;
  user_id: string;
  message: string;
  created_at: string;
  user_name: string;
  avatar: string;
  /** Корневой комментарий ветки (null — обычный комментарий). */
  parent_id?: string | null;
  /** Имя автора комментария, на который ответили — для подписи «в ответ …». */
  reply_to_name?: string | null;
  /** Комментарий оставлен от лица компании (магазина). */
  company_id?: string | null;
  company_name?: string | null;
  company_slug?: string | null;
  company_logo?: string | null;
  /** Компания-адресат ответа (для подписи «в ответ Магазин»). */
  reply_to_company_id?: string | null;
}

export async function getStoryReplies(type: 'user' | 'company', storyId: string): Promise<StoryReply[]> {
  const data = await get<{ replies: StoryReply[] }>(`/stories/${type}/${encodeURIComponent(storyId)}/replies`);
  return data.replies ?? [];
}

export async function sendStoryReply(
  type: 'user' | 'company',
  storyId: string,
  message: string,
  parentId?: string | null,
  asCompany?: boolean
): Promise<{ reply: StoryReply; conversation_id: string | null }> {
  return post(
    `/stories/${type}/${encodeURIComponent(storyId)}/replies`,
    {
      message,
      ...(parentId ? { parent_id: parentId } : {}),
      ...(asCompany ? { as_company: true } : {}),
    },
    getToken() ?? undefined
  );
}

export async function updateStoryReply(type: 'user' | 'company', storyId: string, replyId: string, message: string): Promise<StoryReply> {
  const data = await patch<{ reply: StoryReply }>(
    `/stories/${type}/${encodeURIComponent(storyId)}/replies/${encodeURIComponent(replyId)}`,
    { message },
    getToken() ?? undefined
  );
  return data.reply;
}

/** Удаляет комментарий (ответы в ветке удаляются каскадом). Возвращает число удалённых. */
export async function deleteStoryReply(type: 'user' | 'company', storyId: string, replyId: string): Promise<{ deleted: number }> {
  const data = await del<{ ok?: boolean; deleted?: number }>(
    `/stories/${type}/${encodeURIComponent(storyId)}/replies/${encodeURIComponent(replyId)}`,
    getToken() ?? undefined
  );
  return { deleted: typeof data?.deleted === 'number' ? data.deleted : 1 };
}

export async function getCompanyAnalytics(companyId: string, period: string = 'month'): Promise<LegacyAny> {
  return get(`/services/analytics/${encodeURIComponent(companyId)}?period=${period}`, getToken() ?? undefined);
}

export async function getPremiumCompanies(): Promise<{ id: string; name: string; slug: string; logo: string; description: string; rating: number; reviews_count: number }[]> {
  const data = await get<{ companies: LegacyAnyArray }>('/services/premium-companies');
  return data.companies ?? [];
}

/**
 * Лента «Шопы (Магазины)» для главной. Сервер сам выбирает 1–2 продвигаемых
 * магазина с ротацией и дописывает остальные компании в порядке очереди.
 */
export async function fetchShopPromoCompanies(limit = 12): Promise<Company[]> {
  const data = await get<{ companies: Company[] }>(`/services/shop-companies?limit=${limit}`);
  return data.companies ?? [];
}

/** Активные и прошедшие рекламные размещения компаний текущего пользователя. */
export async function fetchMyShopPromotions(): Promise<ShopPromotion[]> {
  const data = await get<{ promotions: ShopPromotion[] }>('/services/shop-promotions/my', getToken() ?? undefined);
  return data.promotions ?? [];
}

// ===================== Admin: Отзывы (Этап 2) =====================

export async function getAdminReviews(options?: {
  type?: ReviewTargetType;
  status?: string;
  limit?: number;
}): Promise<Review[]> {
  const params = new URLSearchParams();
  if (options?.type) params.set('type', options.type);
  if (options?.status) params.set('status', options.status);
  if (options?.limit) params.set('limit', String(options.limit));
  const qs = params.toString();
  const data = await get<{ reviews: Review[] }>(`/admin/reviews${qs ? `?${qs}` : ''}`, getToken() ?? undefined);
  return data.reviews ?? [];
}

export async function getAdminReviewComplaints(status?: string): Promise<ReviewComplaint[]> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : '';
  const data = await get<{ complaints: ReviewComplaint[] }>(`/admin/review-complaints${qs}`, getToken() ?? undefined);
  return data.complaints ?? [];
}

export async function resolveReviewComplaint(id: string, decision: 'keep' | 'hide' | 'delete', moderation_reason?: string): Promise<LegacyAny> {
  return post(
    `/admin/review-complaints/${encodeURIComponent(id)}/resolve`,
    { decision, moderation_reason },
    getToken() ?? undefined
  );
}

// ===================== Admin: Telegram (Этап 2) =====================

export async function getBroadcasts(): Promise<Broadcast[]> {
  const data = await get<{ broadcasts: Broadcast[] }>('/broadcasts', getToken() ?? undefined);
  return data.broadcasts ?? [];
}

export async function createBroadcast(payload: {
  title: string;
  audience: LegacyAnyRecord;
  category: string;
  message: string;
  channels?: string[];
}): Promise<Broadcast> {
  const data = await post<{ broadcast: Broadcast }>('/broadcasts', payload, getToken() ?? undefined);
  return data.broadcast;
}

export async function previewBroadcast(id: string): Promise<{ broadcast: Broadcast; estimated_recipients: number }> {
  const data = await post<{ broadcast: Broadcast; estimated_recipients: number }>(
    `/broadcasts/${encodeURIComponent(id)}/preview`,
    undefined,
    getToken() ?? undefined
  );
  return data;
}

/** Тест уходит на устройство администратора — им и проверяется доставка. */
export async function testBroadcast(id: string): Promise<LegacyAny> {
  return post(`/broadcasts/${encodeURIComponent(id)}/test`, undefined, getToken() ?? undefined);
}

export async function sendBroadcast(id: string): Promise<{ status: string; message: string }> {
  const data = await post<{ status: string; message: string }>(
    `/broadcasts/${encodeURIComponent(id)}/send`,
    undefined,
    getToken() ?? undefined
  );
  return data;
}

export async function cancelBroadcast(id: string): Promise<Broadcast> {
  const data = await post<{ broadcast: Broadcast }>(
    `/broadcasts/${encodeURIComponent(id)}/cancel`,
    undefined,
    getToken() ?? undefined
  );
  return data.broadcast;
}

export async function getBroadcastRecipients(id: string, limit = 50, offset = 0): Promise<LegacyAnyArray> {
  const data = await get<{ recipients: LegacyAnyArray }>(
    `/broadcasts/${encodeURIComponent(id)}/recipients?limit=${limit}&offset=${offset}`,
    getToken() ?? undefined
  );
  return data.recipients ?? [];
}

export async function getAdminUserStories(params?: { limit?: number; offset?: number; search?: string; include_all?: boolean }): Promise<{ stories: UserStory[]; has_more: boolean; next_offset: number }> {
  const sp = new URLSearchParams();
  if (params?.limit) sp.set('limit', String(params.limit));
  if (params?.offset) sp.set('offset', String(params.offset));
  if (params?.search) sp.set('search', params.search);
  if (params?.include_all) sp.set('include_all', 'true');
  const qs = sp.toString();
  const data = await get<{ stories: UserStory[]; has_more: boolean; next_offset: number }>(`/stories/users${qs ? '?' + qs : ''}`, getToken() ?? undefined);
  return { stories: data.stories ?? [], has_more: data.has_more ?? false, next_offset: data.next_offset ?? 0 };
}


export interface MaxAccount {
  id: string;
  max_user_id: number;
  max_username: string | null;
  max_first_name: string | null;
  max_chat_id: string;
  linked_at: string;
}

export interface MaxSettings {
  max_enabled: boolean;
  max_chat_id: string;
  categories: Record<string, boolean>;
}

export async function getMaxLinkStatus(): Promise<{ linked: boolean; accounts: MaxAccount[] }> {
  const data = await get<{ linked: boolean; accounts: MaxAccount[] }>('/max/link-status', getToken() ?? undefined);
  return { linked: data.linked ?? false, accounts: data.accounts ?? [] };
}

export async function startMaxLink(): Promise<{ code: string; instructions: string }> {
  const data = await post<{ code: string; instructions: string }>('/max/link', undefined, getToken() ?? undefined);
  return data;
}

export async function unlinkMax(): Promise<void> {
  await del('/max/auth/link', getToken() ?? undefined);
}

export async function getMaxNotificationSettings(): Promise<MaxSettings> {
  const data = await get<MaxSettings>('/max/settings', getToken() ?? undefined);
  return {
    max_enabled: !!data.max_enabled,
    max_chat_id: data.max_chat_id ?? '',
    categories: data.categories ?? {},
  };
}

export async function saveMaxNotificationSettings(settings: {
  max_enabled?: boolean;
  categories?: Record<string, boolean>;
}): Promise<void> {
  await post('/max/settings', settings, getToken() ?? undefined);
}

// ===================== MAX: админ =====================

export interface MaxBotStatus {
  running: boolean;
  tokenSet: boolean;
  adminChatId: boolean;
  lastError: string;
  startedAt: string | null;
  stoppedAt: string | null;
}

export async function getMaxBotStatus(): Promise<MaxBotStatus> {
  const data = await get<{ bot: MaxBotStatus }>('/max/admin/bot/status', getToken() ?? undefined);
  return data.bot ?? { running: false, tokenSet: false, adminChatId: false, lastError: '', startedAt: null, stoppedAt: null };
}

export async function startMaxBot(): Promise<{ ok: boolean; bot?: MaxBotStatus }> {
  return post('/max/admin/bot/start', {}, getToken() ?? undefined);
}

export async function stopMaxBot(): Promise<{ ok: boolean; bot?: MaxBotStatus }> {
  return post('/max/admin/bot/stop', {}, getToken() ?? undefined);
}

// ===================== Платные услуги =====================

/** GET /api/paid-services — публичный каталог активных услуг. */
export async function getPaidServices(): Promise<PaidService[]> {
  const data = await get<{ services: PaidService[] }>('/paid-services');
  return data.services ?? [];
}

/** POST /api/paid-services/:id/order — оформить услугу для компании (auth, владелец). */
export async function orderPaidService(
  serviceId: string,
  payload: { companyId: string; listingId?: string }
): Promise<CompanyServiceOrder> {
  const data = await post<{ order: CompanyServiceOrder }>(
    `/paid-services/${encodeURIComponent(serviceId)}/order`,
    { company_id: payload.companyId, listing_id: payload.listingId ?? null },
    getToken() ?? undefined
  );
  return data.order;
}

/** GET /api/companies/:id/paid-services — активные/истёкшие услуги компании (владелец). */
export async function getCompanyPaidServices(companyId: string): Promise<CompanyServiceOrder[]> {
  const data = await get<{ orders: CompanyServiceOrder[] }>(
    `/companies/${encodeURIComponent(companyId)}/paid-services`,
    getToken() ?? undefined
  );
  return data.orders ?? [];
}

// --- Admin CRUD: каталог платных услуг ---

/** GET /api/admin/paid-services — все услуги каталога (включая неактивные). */
export async function getAdminPaidServices(): Promise<PaidService[]> {
  const data = await get<{ services: PaidService[] }>('/admin/paid-services', getToken() ?? undefined);
  return data.services ?? [];
}

/** POST /api/admin/paid-services — создать услугу. */
export async function createAdminPaidService(payload: Partial<PaidService> & { code: string; name: string }): Promise<PaidService> {
  const data = await post<{ service: PaidService }>('/admin/paid-services', payload, getToken() ?? undefined);
  return data.service;
}

/** PATCH /api/admin/paid-services/:id — изменить услугу. */
export async function updateAdminPaidService(id: string, payload: Partial<PaidService>): Promise<PaidService> {
  const data = await patch<{ service: PaidService }>(
    `/admin/paid-services/${encodeURIComponent(id)}`,
    payload,
    getToken() ?? undefined
  );
  return data.service;
}

/** DELETE /api/admin/paid-services/:id — удалить услугу. */
export async function deleteAdminPaidService(id: string): Promise<void> {
  await del(`/admin/paid-services/${encodeURIComponent(id)}`, getToken() ?? undefined);
}

// ===================== Новая система услуг (023) =====================

import type {
  UserServiceOrder, ShopDomain, ShopDomainStatus, ShopDomainInfo, ShopDomainRequest,
  ShopDomainPurchaseResult, AdminDomainItem, AdminDomainDetail, AdminDomainListResult,
} from '@/lib/types';

/** GET /api/services?target= — каталог услуг по типу. */
export async function fetchServices(target?: string): Promise<PaidService[]> {
  const q = target ? `?target=${target}` : '';
  const data = await get<{ services: PaidService[] }>(`/services${q}`);
  return data.services ?? [];
}

// -------------------- Поддомены магазинов: модерация --------------------
// Чтения не роняют UI, если новый роут ещё не задеплоен: возвращаем пустую
// информацию без toast. Записи, наоборот, пробрасывают ошибку сервера.

const EMPTY_SHOP_DOMAIN_INFO: ShopDomainInfo = { domain: null, request: null, status: 'none' };

function normalizeShopDomainStatus(raw: unknown, hasDomain = false): ShopDomainStatus {
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (value === 'pending' || value === 'moderation') return 'pending';
  if (value === 'rejected' || value === 'declined') return 'rejected';
  if (value === 'approved' || value === 'active' || value === 'connected') return 'approved';
  return hasDomain ? 'approved' : 'none';
}

function shopDomainReason(row: LegacyAnyRecord | null): string | null {
  if (!row) return null;
  for (const key of ['reject_reason', 'rejection_reason', 'reason']) {
    const value = row[key];
    if (value != null && String(value).trim()) return String(value);
  }
  return null;
}

function normalizeShopDomain(row: LegacyAnyRecord | null): ShopDomain | null {
  if (!row) return null;
  const subdomain = String(row.subdomain ?? row.name ?? row.domain ?? '').trim();
  if (!subdomain) return null;
  return {
    subdomain,
    name: row.name != null ? String(row.name) : subdomain,
    mode: row.mode === 'buy' ? 'buy' : 'rent',
    status: row.status != null ? String(row.status) : undefined,
    expires_at: row.expires_at != null ? String(row.expires_at) : null,
  };
}

function normalizeShopDomainRequest(
  row: LegacyAnyRecord | null,
  fallbackCompanyId = '',
): ShopDomainRequest | null {
  if (!row) return null;
  const meaningful = ['id', 'status', 'name', 'subdomain', 'company_id', 'reject_reason', 'rejection_reason', 'reason', 'created_at']
    .some((key) => row[key] != null);
  if (!meaningful) return null;
  const name = String(row.name ?? row.subdomain ?? row.domain ?? '').trim();
  const status = normalizeShopDomainStatus(row.status);
  return {
    id: String(row.id ?? ''),
    company_id: String(row.company_id ?? fallbackCompanyId),
    name,
    subdomain: row.subdomain != null ? String(row.subdomain) : name,
    mode: row.mode === 'buy' ? 'buy' : 'rent',
    status: status === 'none' ? 'pending' : status,
    reject_reason: shopDomainReason(row),
    created_at: row.created_at != null ? String(row.created_at) : '',
    updated_at: row.updated_at != null ? String(row.updated_at) : null,
    reviewed_at: row.reviewed_at != null ? String(row.reviewed_at) : null,
    reviewed_by: row.reviewed_by != null ? String(row.reviewed_by) : null,
  };
}

function normalizeShopDomainInfo(data: unknown, companyId: string): ShopDomainInfo {
  const root = asObject(data);
  if (!root) return { ...EMPTY_SHOP_DOMAIN_INFO };
  const domain = normalizeShopDomain(asObject(root.domain));
  const rawRequest = asObject(root.request);
  // Статус может прийти отдельным роутом: { status, reject_reason } без request.
  const hasTopLevelRequest = !rawRequest && (
    root.status != null || shopDomainReason(root) != null || root.created_at != null
  );
  const request = normalizeShopDomainRequest(rawRequest ?? (hasTopLevelRequest ? root : null), companyId);
  return {
    domain,
    request,
    status: normalizeShopDomainStatus(root.status ?? request?.status, !!domain),
  };
}

function domainRead(path: string, signal?: AbortSignal): Promise<LegacyAny> {
  return apiRequest<LegacyAny>('GET', path, {
    token: getToken() ?? undefined,
    signal,
    notifyOnError: false,
    retries: 0,
  });
}

/** Проверка доступности имени поддомена. */
export async function checkShopDomain(name: string): Promise<{ name: string; available: boolean }> {
  return get(`/services/domain/check?name=${encodeURIComponent(name)}`, getToken() ?? undefined);
}

/** GET /api/services/domain/my — активный адрес + статус заявки. */
export async function getMyShopDomain(companyId: string, signal?: AbortSignal): Promise<ShopDomainInfo> {
  const query = encodeURIComponent(companyId);
  try {
    const info = normalizeShopDomainInfo(await domainRead(`/services/domain/my?company_id=${query}`, signal), companyId);
    // Если бэкенд отдал только адрес/пустой статус — уточняем заявку отдельным роутом.
    if (!info.request && info.status !== 'approved') {
      try {
        const other = normalizeShopDomainInfo(await domainRead(`/services/domain/request?company_id=${query}`, signal), companyId);
        if (other.request || other.status !== 'none') {
          return {
            domain: info.domain ?? other.domain,
            request: other.request ?? info.request,
            status: other.request ? other.status : info.status,
          };
        }
      } catch { /* новый роут может отсутствовать — тихо игнорируем */ }
    }
    return info;
  } catch {
    return { ...EMPTY_SHOP_DOMAIN_INFO };
  }
}

/** GET /api/services/domain/request — статус заявки и причина отклонения. */
export async function getShopDomainRequest(companyId: string, signal?: AbortSignal): Promise<ShopDomainInfo> {
  try {
    return normalizeShopDomainInfo(
      await domainRead(`/services/domain/request?company_id=${encodeURIComponent(companyId)}`, signal),
      companyId,
    );
  } catch {
    return { ...EMPTY_SHOP_DOMAIN_INFO };
  }
}

/** POST /api/services/domain/buy — заявка уходит на модерацию. */
export async function buyShopDomain(payload: {
  name: string;
  mode: 'rent' | 'buy';
  companyId: string;
  promoCode?: string;
}): Promise<ShopDomainPurchaseResult> {
  const data = await post<LegacyAny>('/services/domain/buy', {
    name: payload.name,
    mode: payload.mode,
    company_id: payload.companyId,
    promo_code: payload.promoCode,
  }, getToken() ?? undefined);
  const info = normalizeShopDomainInfo(data, payload.companyId);
  const root = asObject(data);
  const order = asObject(root?.order);
  return {
    ...info,
    // Если новый бэкенд вернул заявку без явного статуса — она на проверке.
    status: info.request ? info.status : 'pending',
    order: order && order.id != null ? { id: String(order.id) } : null,
  };
}

export async function releaseShopDomain(companyId: string): Promise<void> {
  await del(`/services/domain/release?company_id=${encodeURIComponent(companyId)}`, getToken() ?? undefined);
}

function normalizeAdminDomainItem(row: LegacyAnyRecord): AdminDomainItem {
  const request = normalizeShopDomainRequest(row) ?? ({} as ShopDomainRequest);
  const company = asObject(row.company);
  return {
    ...request,
    company: company as Partial<Company> | null,
    company_name: String(row.company_name ?? company?.name ?? ''),
    company_slug: String(row.company_slug ?? company?.slug ?? ''),
    company_logo: String(row.company_logo ?? company?.logo ?? ''),
    owner_name: row.owner_name != null ? String(row.owner_name) : undefined,
    owner_email: row.owner_email != null ? String(row.owner_email) : undefined,
    reviewed_by_name: row.reviewed_by_name != null ? String(row.reviewed_by_name) : null,
  };
}

function adminDomainListPath(path: string, params: { limit?: number; offset?: number; search?: string } = {}): string {
  const query = new URLSearchParams();
  if (params.limit) query.set('limit', String(params.limit));
  if (params.offset) query.set('offset', String(params.offset));
  if (params.search?.trim()) query.set('search', params.search.trim());
  return query.toString() ? `${path}?${query.toString()}` : path;
}

async function fetchAdminDomainList(
  path: string,
  params: { limit?: number; offset?: number; search?: string } = {},
): Promise<AdminDomainListResult> {
  try {
    const data = await domainRead(adminDomainListPath(path, params));
    const root = asObject(data);
    const raw = Array.isArray(root?.requests)
      ? root.requests
      : Array.isArray(root?.items)
      ? root.items
      : Array.isArray(root?.history)
      ? root.history
      : Array.isArray(data)
      ? data
      : [];
    const requests = raw
      .map((item) => normalizeAdminDomainItem(asObject(item) ?? {}))
      .filter((item) => item.id || item.company_id || item.name);
    return { requests, total: Number(root?.total ?? requests.length) || requests.length };
  } catch {
    return { requests: [], total: 0 };
  }
}

/** GET /api/admin/domains/pending — очередь заявок на поддомены. */
export function fetchAdminDomainsPending(params: { limit?: number; offset?: number; search?: string } = {}) {
  return fetchAdminDomainList('/admin/domains/pending', params);
}

/** GET /api/admin/domains/history — история решений по поддоменам. */
export function fetchAdminDomainsHistory(params: { limit?: number; offset?: number; search?: string } = {}) {
  return fetchAdminDomainList('/admin/domains/history', params);
}

/** GET /api/admin/domains/:id — детали заявки. */
export async function fetchAdminDomainDetail(id: string): Promise<AdminDomainDetail | null> {
  try {
    const data = await domainRead(`/admin/domains/${encodeURIComponent(id)}`);
    const root = asObject(data);
    if (!root) return null;
    const source = asObject(root.request) ?? root;
    const request = normalizeShopDomainRequest({ ...source, id: source.id ?? id });
    if (!request) return null;
    return {
      request,
      company: (asObject(root.company) as Partial<Company> | null) ?? null,
      owner: (asObject(root.owner) as Partial<Profile> | null) ?? null,
    };
  } catch {
    return null;
  }
}

export interface ShopDomainApproveResult {
  /** Результат синхронизации Let's Encrypt-сертификата для поддомена. */
  tls?: { ok?: boolean; skipped?: boolean; error?: string };
}

/** POST /api/admin/domains/:id/approve — одобрить заявку. */
export async function approveShopDomain(id: string): Promise<ShopDomainApproveResult> {
  const data = await post<LegacyAny>(
    `/admin/domains/${encodeURIComponent(id)}/approve`,
    {},
    getToken() ?? undefined
  );
  const tls = data && typeof data === 'object' && data.tls && typeof data.tls === 'object'
    ? (data.tls as { ok?: boolean; skipped?: boolean; error?: string })
    : undefined;
  return { tls };
}

/** POST /api/admin/domains/:id/reject — отклонить с обязательной причиной. */
export async function rejectShopDomain(id: string, reason: string): Promise<void> {
  await post(`/admin/domains/${encodeURIComponent(id)}/reject`, { reason }, getToken() ?? undefined);
}

/** Неиспользованные бусты из купленных пакетов. */
export async function fetchMyBoostCredits(): Promise<{ bump: number; highlight: number; vip: number }> {
  const data = await get<{ credits: { bump: number; highlight: number; vip: number } }>(
    '/services/my-credits',
    getToken() ?? undefined
  );
  return data.credits ?? { bump: 0, highlight: 0, vip: 0 };
}

/** GET /api/services/my — активные услуги текущего пользователя. */
export async function fetchMyServices(): Promise<UserServiceOrder[]> {
  const data = await get<{ orders: UserServiceOrder[] }>('/services/my', getToken() ?? undefined);
  return data.orders ?? [];
}

/** POST /api/services/buy — купить услугу физлицу. */
export async function buyService(serviceId: string, listingId?: string): Promise<{ order: UserServiceOrder; balance: number }> {
  return post('/services/buy', { service_id: serviceId, listing_id: listingId }, getToken() ?? undefined);
}

/** POST /api/services/buy-story — оплатить сторис (19₽). */
export async function buyStory(): Promise<{ ok: boolean; balance: number; charged: number }> {
  return post('/services/buy-story', {}, getToken() ?? undefined);
}

/** GET /api/services/company/:companyId — услуги и пакет компании. */
export async function fetchCompanyServices(companyId: string): Promise<{ package: LegacyAny; orders: CompanyServiceOrder[] }> {
  return get(`/services/company/${encodeURIComponent(companyId)}`, getToken() ?? undefined);
}

/** POST /api/services/buy-company — купить услугу для компании. */
export async function buyCompanyService(serviceId: string, companyId: string, listingId?: string, seoSlug?: string): Promise<{ order: CompanyServiceOrder; balance: number }> {
  return post('/services/buy-company', { service_id: serviceId, company_id: companyId, listing_id: listingId, seo_slug: seoSlug }, getToken() ?? undefined);
}

// ===================== AI-помощник компании в чате =====================

export interface CompanyAiBotSettings {
  enabled: boolean;
  name: string;
  greeting: string;
  instructions: string;
  fallback: string;
  notify_owner: boolean;
}

export interface CompanyAiBotService {
  id: string;
  code: string;
  name: string;
  description: string;
  price: number;
  currency: string;
  duration_days: number;
}

export interface CompanyAiBotState {
  service: CompanyAiBotService | null;
  active: boolean;
  expires_at: string | null;
  bot: CompanyAiBotSettings;
  can_edit: boolean;
  stats: { replies_30d: number; conversations_30d: number };
}

/** GET /api/companies/:id/ai-bot — настройки, подписка и статистика бота. */
export async function getCompanyAiBot(companyId: string): Promise<CompanyAiBotState> {
  return get(`/companies/${encodeURIComponent(companyId)}/ai-bot`, getToken() ?? undefined);
}

/** PATCH /api/companies/:id/ai-bot — сохранить настройки (владелец). */
export async function saveCompanyAiBot(
  companyId: string,
  payload: Partial<CompanyAiBotSettings>
): Promise<CompanyAiBotSettings> {
  const data = await patch<{ bot: CompanyAiBotSettings }>(
    `/companies/${encodeURIComponent(companyId)}/ai-bot`,
    payload,
    getToken() ?? undefined
  );
  return data.bot;
}

/** POST /api/companies/:id/ai-bot/test — пробный ответ GigaChat. */
export async function testCompanyAiBot(companyId: string, message: string): Promise<string> {
  const data = await post<{ reply: string }>(
    `/companies/${encodeURIComponent(companyId)}/ai-bot/test`,
    { message },
    getToken() ?? undefined
  );
  return data.reply;
}

// ===================== Home page constructor =====================

export interface HomeModuleSetting {
  [key: string]: string | number | boolean;
}

export interface HomeModule {
  id: string;
  type: string;
  enabled: boolean;
  order: number;
  title: string;
  settings: HomeModuleSetting;
}

export interface HomeConfig {
  modules: HomeModule[];
  global: {
    sectionSpacing?: string;
    buttonStyle?: string;
    sectionRadius?: string;
  };
}

export async function getHomeConfig(): Promise<HomeConfig> {
  const data = await get<HomeConfig>('/home-config');
  return data ?? { modules: [], global: {} };
}

export async function saveHomeConfig(config: HomeConfig): Promise<void> {
  await put('/home-config', config, getToken() ?? undefined);
}

// ─── Similar listings ─────────────────────────────────────────────────────────
export async function fetchSimilarListings(slug: string, signal?: AbortSignal): Promise<Listing[]> {
  return get<Listing[]>(`/listings/${slug}/similar`, undefined, signal);
}

// ─── Push ─────────────────────────────────────────────────────────────────────
export async function subscribePush(sub: PushSubscriptionJSON): Promise<void> {
  await post('/push/subscribe', sub, getToken() ?? undefined);
}
export async function unsubscribePush(endpoint: string): Promise<void> {
  await post('/push/unsubscribe', { endpoint }, getToken() ?? undefined);
}
export async function getVapidKey(): Promise<string> {
  const d = await get<{ key: string }>('/push/vapid-key');
  return d?.key ?? '';
}

// ─── Export ───────────────────────────────────────────────────────────────────
/**
 * URL для обычной ссылки <a download>: авторизация идёт через httpOnly-cookie.
 * Токен НЕ должен попадать в URL — он оставляется в истории/логах/Referer.
 */
export function getExportUrl(type: 'listings' | 'orders'): string {
  return `${getApiUrl()}/export/${type}`;
}

/**
 * Вариант для клиентов без cookie (например, мобильный токен в localStorage):
 * скачиваем через fetch+Blob и передаём токен в заголовке, а не в адресе.
 */
export async function downloadExport(
  type: 'listings' | 'orders',
  signal?: AbortSignal
): Promise<void> {
  const token = getToken();
  const res = await fetch(`${getApiUrl()}/export/${type}`, {
    credentials: 'include',
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    signal,
  });
  if (!res.ok) throw new Error(`Ошибка выгрузки (${res.status})`);
  const blobUrl = URL.createObjectURL(await res.blob());
  try {
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = `${type}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    // Даём браузеру время начать скачивание до освобождения blob URL.
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  }
}

// ===================== Site templates / modules =====================

export interface TemplatesAdminResponse {
  engineVersion: string;
  allowScripts: boolean;
  templates: SiteTemplate[];
}

/** Полный список шаблонов и модулей (только админ). */
export async function fetchTemplatesAdmin(): Promise<TemplatesAdminResponse> {
  return get<TemplatesAdminResponse>('/templates', getToken() ?? undefined);
}

/** Загрузка ZIP-пакета шаблона/модуля/скрипта старой системы SiteRuntime. */
export async function uploadTemplatePackage(
  file: File,
  expectedType?: 'template' | 'module' | 'script'
): Promise<{ template: SiteTemplate; message?: string }> {
  const form = new FormData();
  form.append('file', file);
  if (expectedType) form.append('expectedType', expectedType);
  return apiRequest<{ template: SiteTemplate; message?: string }>('POST', '/templates/upload', {
    body: form,
    token: getToken() ?? undefined,
  });
}

/** Включить/выключить шаблон или модуль для всего сайта. */
export async function setTemplateEnabled(
  id: string,
  enabled: boolean
): Promise<{ template: SiteTemplate }> {
  return patch<{ template: SiteTemplate }>(
    `/templates/${encodeURIComponent(id)}/enabled`,
    { enabled },
    getToken() ?? undefined
  );
}

/** Сделать шаблон активным (site-wide). */
export async function activateSiteTemplate(
  id: string,
  applyHome = false
): Promise<{ template: SiteTemplate }> {
  return post<{ template: SiteTemplate }>(
    `/templates/${encodeURIComponent(id)}/activate`,
    { applyHome },
    getToken() ?? undefined
  );
}

/** Снять активность с шаблона. */
export async function deactivateSiteTemplate(id: string): Promise<{ template: SiteTemplate }> {
  return post<{ template: SiteTemplate }>(
    `/templates/${encodeURIComponent(id)}/deactivate`,
    undefined,
    getToken() ?? undefined
  );
}

/** Удалить загруженный пакет (встроенные шаблоны удалить нельзя). */
export async function deleteSiteTemplate(id: string): Promise<void> {
  await del(`/templates/${encodeURIComponent(id)}`, getToken() ?? undefined);
}

export async function fetchTemplateScriptSettings(): Promise<{ allowScripts: boolean }> {
  return get<{ allowScripts: boolean }>('/templates/settings', getToken() ?? undefined);
}

export async function updateTemplateScriptSettings(
  allowScripts: boolean
): Promise<{ allowScripts: boolean }> {
  return patch<{ allowScripts: boolean }>(
    '/templates/settings',
    { allowScripts },
    getToken() ?? undefined
  );
}

// ===================== Форум и роли команды =====================

export async function fetchForumCategories(): Promise<ForumCategory[]> {
  const data = await get<{ categories: ForumCategory[] }>('/forum/categories');
  return data.categories ?? [];
}

export async function fetchForumTopics(options: {
  categoryId?: string;
  page?: number;
  limit?: number;
} = {}): Promise<{ topics: ForumTopic[]; total: number; page: number; limit: number }> {
  const params = new URLSearchParams();
  if (options.categoryId) params.set('categoryId', options.categoryId);
  if (options.page) params.set('page', String(options.page));
  if (options.limit) params.set('limit', String(options.limit));
  const qs = params.toString();
  return get<{ topics: ForumTopic[]; total: number; page: number; limit: number }>(
    `/forum/topics${qs ? `?${qs}` : ''}`
  );
}

export async function fetchForumTopic(id: string): Promise<{ topic: ForumTopic; posts: ForumPost[] }> {
  return get<{ topic: ForumTopic; posts: ForumPost[] }>(`/forum/topics/${encodeURIComponent(id)}`);
}

export async function createForumTopic(payload: {
  categoryId: string;
  title: string;
  body: string;
}): Promise<ForumTopic> {
  const data = await post<{ topic: ForumTopic }>('/forum/topics', payload, getToken() ?? undefined);
  return data.topic;
}

export async function createForumPost(
  topicId: string,
  body: string
): Promise<ForumPost> {
  const data = await post<{ post: ForumPost }>(
    `/forum/topics/${encodeURIComponent(topicId)}/posts`,
    { body },
    getToken() ?? undefined
  );
  return data.post;
}

export async function moderateForumTopic(
  id: string,
  payload: { isPinned?: boolean; isClosed?: boolean }
): Promise<ForumTopic> {
  const data = await patch<{ topic: ForumTopic }>(
    `/forum/topics/${encodeURIComponent(id)}`,
    payload,
    getToken() ?? undefined
  );
  return data.topic;
}

export async function updateForumPost(id: string, body: string): Promise<ForumPost> {
  const data = await patch<{ post: ForumPost }>(
    `/forum/posts/${encodeURIComponent(id)}`,
    { body },
    getToken() ?? undefined
  );
  return data.post;
}

export async function deleteForumPost(id: string): Promise<void> {
  await del(`/forum/posts/${encodeURIComponent(id)}`, getToken() ?? undefined);
}

export async function fetchForumMe(): Promise<AccessInfo> {
  return get<AccessInfo>('/forum/me', getToken() ?? undefined);
}

export async function fetchTeamRoles(): Promise<TeamRole[]> {
  const data = await get<{ roles: TeamRole[] }>('/team/roles');
  return data.roles ?? [];
}

export async function fetchTeamMembers(): Promise<TeamMember[]> {
  const data = await get<{ members: TeamMember[] }>('/team/members', getToken() ?? undefined);
  return data.members ?? [];
}

export async function assignTeamMember(userId: string, roleSlug: string): Promise<TeamMember> {
  const data = await post<{ member: TeamMember }>(
    '/team/members',
    { userId, roleSlug },
    getToken() ?? undefined
  );
  return data.member;
}

export async function removeTeamMember(id: string): Promise<void> {
  await del(`/team/members/${encodeURIComponent(id)}`, getToken() ?? undefined);
}

// ===================== Company verification =====================
// Чтения graceful-degrade: пока роуты верификации не задеплоены, страницы
// кабинета/админки продолжают работать и не показывают toast. Записи, наоборот,
// бросают ошибку с текстом сервера — пользователь видит понятную причину.

function normalizeVerificationStatus(value: unknown): CompanyVerificationStatus {
  return value === 'none' || value === 'pending' || value === 'approved' || value === 'rejected'
    ? value
    : 'none';
}

function verificationReason(row: LegacyAnyRecord): string | null {
  if (row.reason != null) return String(row.reason);
  if (row.rejection_reason != null) return String(row.rejection_reason);
  if (row.reject_reason != null) return String(row.reject_reason);
  return null;
}

function normalizeVerificationRequest(
  row: LegacyAnyRecord | null,
  fallbackCompanyId = '',
): CompanyVerificationRequest | null {
  if (!row) return null;
  const rawDocs = Array.isArray(row.documents)
    ? row.documents
    : Array.isArray(row.documents_urls)
    ? row.documents_urls
    : [];
  return {
    id: String(row.id ?? ''),
    company_id: String(row.company_id ?? fallbackCompanyId),
    inn: String(row.inn ?? ''),
    ogrn: String(row.ogrn ?? ''),
    kpp: String(row.kpp ?? ''),
    legal_address: String(row.legal_address ?? ''),
    website: String(row.website ?? ''),
    contact_person: String(row.contact_person ?? row.contact ?? ''),
    documents: rawDocs.filter((url): url is string => typeof url === 'string' && !!url),
    status: normalizeVerificationStatus(row.status),
    reason: verificationReason(row),
    rejection_reason: verificationReason(row),
    created_at: String(row.created_at ?? ''),
    updated_at: row.updated_at != null ? String(row.updated_at) : null,
    reviewed_at: row.reviewed_at != null ? String(row.reviewed_at) : null,
    reviewed_by: row.reviewed_by != null ? String(row.reviewed_by) : null,
  };
}

function normalizeVerificationAdminItem(row: LegacyAnyRecord): CompanyVerificationAdminItem {
  const request = normalizeVerificationRequest(row) ?? ({} as CompanyVerificationRequest);
  const company = asObject(row.company);
  return {
    ...request,
    company: company as Partial<Company> | null,
    company_name: String(row.company_name ?? company?.name ?? ''),
    company_slug: String(row.company_slug ?? company?.slug ?? ''),
    company_logo: String(row.company_logo ?? company?.logo ?? ''),
    company_status: row.company_status != null ? String(row.company_status) : undefined,
    owner_name: row.owner_name != null ? String(row.owner_name) : undefined,
    owner_email: row.owner_email != null ? String(row.owner_email) : undefined,
    reviewed_by_name: row.reviewed_by_name != null ? String(row.reviewed_by_name) : null,
  };
}

function verificationList(path: string, params: { limit?: number; offset?: number; search?: string } = {}) {
  const query = new URLSearchParams();
  if (params.limit) query.set('limit', String(params.limit));
  if (params.offset) query.set('offset', String(params.offset));
  if (params.search?.trim()) query.set('search', params.search.trim());
  return query.toString() ? `${path}?${query.toString()}` : path;
}

/** Данные заявки владельца; null, если бэкенд ещё не отдаёт роут. */
export async function fetchCompanyVerification(
  companyId: string,
  signal?: AbortSignal,
): Promise<CompanyVerificationInfo | null> {
  try {
    const data = await apiRequest<LegacyAny>(
      'GET',
      `/companies/${encodeURIComponent(companyId)}/verification`,
      { token: getToken() ?? undefined, signal, notifyOnError: false, retries: 0 },
    );
    const root = asObject(data);
    if (!root) return null;
    const request = normalizeVerificationRequest(asObject(root.request), companyId);
    return {
      request,
      status: normalizeVerificationStatus(root.status ?? request?.status ?? 'none'),
    };
  } catch {
    return null;
  }
}

export interface CompanyVerificationPayload {
  inn: string;
  ogrn: string;
  kpp?: string;
  legal_address: string;
  website?: string;
  contact_person: string;
  documents: string[];
}

/** POST заявки на верификацию. Ошибки пробрасываются с текстом сервера. */
export async function submitCompanyVerification(
  companyId: string,
  payload: CompanyVerificationPayload,
): Promise<CompanyVerificationInfo> {
  const data = await post<LegacyAny>(
    `/companies/${encodeURIComponent(companyId)}/verification/request`,
    payload,
    getToken() ?? undefined,
  );
  const root = asObject(data);
  const request = normalizeVerificationRequest(asObject(root?.request) ?? root, companyId);
  return {
    request,
    status: normalizeVerificationStatus(root?.status ?? request?.status ?? 'pending'),
  };
}

export interface CompanyVerificationListResult {
  requests: CompanyVerificationAdminItem[];
  total: number;
}

/** GET очереди заявок на проверку (admin). */
export async function fetchAdminVerificationPending(
  params: { limit?: number; offset?: number; search?: string } = {},
): Promise<CompanyVerificationListResult> {
  try {
    const data = await apiRequest<LegacyAny>(
      'GET',
      verificationList('/admin/companies/verification/pending', params),
      { token: getToken() ?? undefined, notifyOnError: false, retries: 0 },
    );
    const root = asObject(data);
    const raw = Array.isArray(root?.requests)
      ? root.requests
      : Array.isArray(data)
      ? data
      : [];
    const requests = raw.map((item) => normalizeVerificationAdminItem(asObject(item) ?? {}));
    return { requests, total: Number(root?.total ?? requests.length) || requests.length };
  } catch {
    return { requests: [], total: 0 };
  }
}

/** GET истории решённых заявок (admin). */
export async function fetchAdminVerificationHistory(
  params: { limit?: number; offset?: number; search?: string } = {},
): Promise<CompanyVerificationListResult> {
  try {
    const data = await apiRequest<LegacyAny>(
      'GET',
      verificationList('/admin/companies/verification/history', params),
      { token: getToken() ?? undefined, notifyOnError: false, retries: 0 },
    );
    const root = asObject(data);
    const raw = Array.isArray(root?.requests)
      ? root.requests
      : Array.isArray(root?.history)
      ? root.history
      : Array.isArray(data)
      ? data
      : [];
    const requests = raw.map((item) => normalizeVerificationAdminItem(asObject(item) ?? {}));
    return { requests, total: Number(root?.total ?? requests.length) || requests.length };
  } catch {
    return { requests: [], total: 0 };
  }
}

/** GET деталей заявки: реквизиты, контакты, документы и данные компании. */
export async function fetchAdminVerificationDetail(
  companyId: string,
): Promise<CompanyVerificationDetail | null> {
  try {
    const data = await apiRequest<LegacyAny>(
      'GET',
      `/admin/companies/verification/${encodeURIComponent(companyId)}`,
      { token: getToken() ?? undefined, notifyOnError: false, retries: 0 },
    );
    const root = asObject(data);
    if (!root) return null;
    const request = normalizeVerificationRequest(asObject(root.request) ?? root, companyId);
    if (!request) return null;
    return {
      request,
      company: (asObject(root.company) as Partial<Company> | null) ?? null,
      owner: (asObject(root.owner) as Partial<Profile> | null) ?? null,
    };
  } catch {
    return null;
  }
}

export async function approveCompanyVerification(companyId: string): Promise<void> {
  await post(
    `/admin/companies/verification/${encodeURIComponent(companyId)}/approve`,
    undefined,
    getToken() ?? undefined,
  );
}

export async function rejectCompanyVerification(companyId: string, reason: string): Promise<void> {
  await post(
    `/admin/companies/verification/${encodeURIComponent(companyId)}/reject`,
    { reason },
    getToken() ?? undefined,
  );
}

// ===================== MAX: вход через бота =====================

/** Сессия входа через MAX: токен и ссылка на бота. */
export interface MaxAuthStart {
  id: string;
  token: string;
  link: string;
  expires_at: string;
  ttl: number;
}

export async function initMaxAuth(platform: 'web' | 'android' = 'web'): Promise<MaxAuthStart> {
  return post('/max/auth/init', { platform });
}

export async function getMaxAuthStatus(
  id: string
): Promise<{ id: string; status: string; mode: string; max_username?: string; expires_at: string }> {
  return get(`/max/auth/status/${encodeURIComponent(id)}`);
}

/** Завершает вход через MAX (сервер выдаёт сессию OkiOk). */
export async function completeMaxAuth(
  id: string,
  token: string
): Promise<{ linked?: boolean; token?: string; user?: LegacyAnyRecord; created?: boolean }> {
  return post('/max/auth/complete', { id, token });
}

/** Привязка MAX к текущему аккаунту OkiOk. */
export async function initMaxAuthLink(platform: 'web' | 'android' = 'web'): Promise<MaxAuthStart> {
  return post('/max/auth/link/init', { platform });
}

// -------------------- Подписки на поисковые запросы --------------------

export interface SavedSearch {
  id: string;
  title: string;
  params: { q?: string; categoryId?: string; city?: string; priceMin?: number; priceMax?: number };
  notify: boolean;
  created_at: string;
  last_notified_at: string | null;
}

/** Мои сохранённые поиски. */
export async function fetchSavedSearches(): Promise<SavedSearch[]> {
  const data = await apiRequest<{ searches: SavedSearch[] }>('GET', '/saved-searches', {
    notifyOnError: false,
  });
  return data.searches ?? [];
}

/** Сохранить поиск: { title?, params, notify? }. */
export async function createSavedSearch(payload: {
  title?: string;
  params: SavedSearch['params'];
  notify?: boolean;
}): Promise<SavedSearch> {
  const data = await apiRequest<{ search: SavedSearch }>('POST', '/saved-searches', {
    body: payload,
  });
  return data.search;
}

/** Включить/выключить уведомления по подписке. */
export async function updateSavedSearch(
  id: string,
  payload: { notify?: boolean; title?: string }
): Promise<SavedSearch> {
  const data = await apiRequest<{ search: SavedSearch }>(
    'PATCH',
    `/saved-searches/${encodeURIComponent(id)}`,
    { body: payload }
  );
  return data.search;
}

/** Удалить подписку. */
export async function deleteSavedSearch(id: string): Promise<void> {
  await apiRequest<void>('DELETE', `/saved-searches/${encodeURIComponent(id)}`);
}

// -------------------- Удаление профиля (30 дней) --------------------

/** Запросить удаление аккаунта: профиль удалится через 30 дней. */
export async function requestProfileDeletion(): Promise<string | null> {
  const data = await apiRequest<{ deletion_requested_at: string | null }>(
    'POST',
    '/profiles/me/delete-request',
    { body: {} }
  );
  return data.deletion_requested_at;
}

/** Отменить запланированное удаление аккаунта. */
export async function cancelProfileDeletion(): Promise<void> {
  await apiRequest<void>('POST', '/profiles/me/delete-cancel', { body: {} });
}

// -------------------- Health-центр админки --------------------

export interface AdminHealthData {
  system: {
    platform: string;
    arch: string;
    cpus: number;
    load: number[];
    uptime_os: number;
    uptime_process: number;
    node: string;
    memory: { total: number; free: number; used_pct: number; rss: number };
    disk: { total: number; free: number; used: number } | null;
  };
  db: {
    size: number;
    connections: number;
    max_connections: number;
    version: string;
    top_tables: { name: string; size: number }[];
  };
  uploads_bytes: number;
  recommendations: { level: 'ok' | 'info' | 'warn' | 'crit'; text: string }[];
  generated_at: string;
}

/** Состояние системы для админ-центра. */
export async function fetchAdminHealth(): Promise<AdminHealthData> {
  return apiRequest<AdminHealthData>('GET', '/admin/health');
}

/** ИИ-черновик ответа оператора по обращению в поддержку. */
export async function generateSupportAiDraft(conversationId: string): Promise<string> {
  const data = await apiRequest<{ draft: string }>('POST', '/support/ai-draft', {
    body: { conversation_id: conversationId },
  });
  return data.draft;
}

// -------------------- История изменений объявления --------------------

export interface ListingChange {
  id: number;
  action: 'price' | 'status' | string;
  old_value: { price?: number; status?: string } | null;
  new_value: { price?: number; status?: string } | null;
  created_at: string;
}

/** История изменений объявления (владелец/админ). */
export async function fetchListingChanges(id: string): Promise<ListingChange[]> {
  const data = await apiRequest<{ changes: ListingChange[] }>(
    'GET',
    `/listings/${encodeURIComponent(id)}/changes`,
    { notifyOnError: false }
  );
  return data.changes ?? [];
}

// -------------------- ИИ для пользователей --------------------

/** Сгенерировать/улучшить название и описание объявления. */
export async function generateListingText(payload: {
  title?: string;
  description?: string;
  categoryName?: string;
}): Promise<{ title: string; description: string }> {
  return apiRequest<{ title: string; description: string }>('POST', '/ai/listing-text', {
    body: payload,
  });
}

export interface CategorySuggestion {
  categoryId: string;
  path: { id: string; name: string; slug: string }[];
  confidence: number;
  reason: string;
}

/** Рекомендация категории (и подкатегорий) по названию/описанию. */
export async function suggestCategory(payload: {
  title?: string;
  description?: string;
}): Promise<CategorySuggestion[]> {
  const data = await apiRequest<{ suggestions: CategorySuggestion[] }>(
    'POST',
    '/ai/suggest-category',
    { body: payload, notifyOnError: false }
  );
  return data.suggestions ?? [];
}

// -------------------- Матрица тарифов --------------------

export interface PackageMatrixFeature {
  key: string;
  label: string;
  type: 'text' | 'count' | 'bool';
}

export interface PackageMatrixPackage {
  code: string;
  name: string;
  price: number;
  currency: string;
  features: Record<string, string | number | boolean>;
}

export interface PackageMatrix {
  packages: PackageMatrixPackage[];
  features: PackageMatrixFeature[];
}

/** Сравнение пакетов услуг (данные из реального состава пакетов). */
export async function fetchPackageMatrix(): Promise<PackageMatrix> {
  return apiRequest<PackageMatrix>('GET', '/services/packages/matrix', {
    notifyOnError: false,
  });
}

// -------------------- Планировщик (крон-менеджер) --------------------

export interface AdminCronJob {
  id: string;
  title: string;
  description: string;
  intervalMs: number | null;
  running: boolean;
  lastRunAt: string | null;
  lastDurationMs: number | null;
  lastResult: unknown;
  lastError: string | null;
}

/** Фоновые задачи сервера и их состояние в текущей сессии. */
export async function fetchAdminCronJobs(): Promise<AdminCronJob[]> {
  const data = await apiRequest<{ jobs: AdminCronJob[] }>('GET', '/admin/cron');
  return data.jobs ?? [];
}

/** Запустить фоновую задачу вручную. */
export async function runAdminCronJob(id: string): Promise<{
  id: string;
  ok: boolean;
  durationMs?: number;
  result?: unknown;
  error?: string;
  skipped?: boolean;
}> {
  return apiRequest('POST', `/admin/cron/${encodeURIComponent(id)}/run`, { body: {} });
}

// -------------------- SEO-посадочные страницы --------------------

export interface SeoLanding {
  id: string;
  slug: string;
  category_id: string | null;
  city: string;
  filter_key: string | null;
  filter_value: string | null;
  h1: string;
  title: string | null;
  description: string | null;
  text_body: string | null;
  is_active: boolean;
  views_count: number;
  created_at: string;
  category_name?: string | null;
  category_slug?: string | null;
}

export interface SeoLandingRelated {
  slug: string;
  h1: string;
}

/** Публичные данные посадочной страницы (/l/:slug). */
export async function fetchSeoLanding(slug: string): Promise<SeoLanding | null> {
  const data = await fetchSeoLandingWithRelated(slug);
  return data?.landing ?? null;
}

/** Посадочная страница + ссылки на другие подборки (внутренняя перелинковка). */
export async function fetchSeoLandingWithRelated(
  slug: string
): Promise<{ landing: SeoLanding; related: SeoLandingRelated[] } | null> {
  try {
    const data = await apiRequest<{ landing: SeoLanding; related?: SeoLandingRelated[] }>(
      'GET',
      `/seo-landings/${encodeURIComponent(slug)}`,
      { notifyOnError: false }
    );
    if (!data?.landing) return null;
    return { landing: data.landing, related: Array.isArray(data.related) ? data.related : [] };
  } catch {
    return null;
  }
}

/** Учесть просмотр посадочной страницы (тихо, без ошибок в UI). */
export async function trackSeoLandingView(slug: string): Promise<void> {
  try {
    await apiRequest('POST', `/seo-landings/${encodeURIComponent(slug)}/view`, {
      body: {},
      notifyOnError: false,
    });
  } catch {
    /* счётчик не важнее страницы */
  }
}

export async function fetchAdminSeoLandings(): Promise<SeoLanding[]> {
  const data = await apiRequest<{ landings: SeoLanding[] }>('GET', '/seo-landings');
  return data.landings ?? [];
}

export type SeoLandingInput = Partial<
  Pick<SeoLanding, 'category_id' | 'city' | 'filter_key' | 'filter_value' | 'h1' | 'title' | 'description' | 'text_body' | 'is_active'>
> & { slug?: string };

export async function createAdminSeoLanding(payload: SeoLandingInput): Promise<SeoLanding> {
  const data = await apiRequest<{ landing: SeoLanding }>('POST', '/seo-landings', { body: payload });
  return data.landing;
}

export async function updateAdminSeoLanding(id: string, payload: SeoLandingInput): Promise<SeoLanding> {
  const data = await apiRequest<{ landing: SeoLanding }>(
    'PATCH',
    `/seo-landings/${encodeURIComponent(id)}`,
    { body: payload }
  );
  return data.landing;
}

export async function deleteAdminSeoLanding(id: string): Promise<void> {
  await apiRequest<void>('DELETE', `/seo-landings/${encodeURIComponent(id)}`);
}