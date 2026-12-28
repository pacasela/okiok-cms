import type { LegacyAnyRecord } from '@/lib/legacyTypes';
export type UserRole = 'user' | 'business' | 'admin' | 'operator' | 'company_owner' | 'company_moderator';

export interface SocialLink {
  platform: string;
  url: string;
}

export interface WorkingHours {
  [key: string]: string;
}

export interface Company {
  id: string;
  user_id: string;
  name: string;
  slug: string;
  logo: string;
  cover_image: string;
  description: string;
  phone: string;
  email: string;
  website: string;
  social_links: SocialLink[];
  address: string;
  /** Город и регион магазина (для фильтров и ленты шопсов). */
  city?: string;
  region?: string;
  working_hours: WorkingHours;
  rating: number;
  reviews_count: number;
  is_verified: boolean;
  is_active: boolean;
  status?: 'pending' | 'active' | 'rejected';
  category?: string;
  inn?: string;
  ogrn?: string;
  kpp?: string;
  legal_address?: string;
  bank?: string;
  created_at: string;
  updated_at: string;
  lat?: number | null;
  lng?: number | null;
  subscriber_count?: number;
  listing_count?: number;
  /** Премиум-витрина (устаревший флаг, оставлен для совместимости). */
  is_premium?: boolean;
  /** VIP-магазин: бейдж витрины и приоритет, не VIP для объявлений. */
  is_vip_magazine?: boolean;
  /** Рекомендация администрации — отдельный бейдж в блоке «Шопы». */
  is_recommended?: boolean;
  /** Активная платная реклама магазина на главной. */
  is_promoted?: boolean;
  promotion_expires_at?: string | null;
  /** Реальная верификация компании (модерация администратором). */
  verification_status?: CompanyVerificationStatus;
  verified_at?: string | null;
}

/** Статус реальной верификации компании. */
export type CompanyVerificationStatus = 'none' | 'pending' | 'approved' | 'rejected';

/** Заявка на верификацию компании (POST /api/companies/:id/verification/request). */
export interface CompanyVerificationRequest {
  id: string;
  company_id: string;
  inn: string;
  ogrn: string;
  kpp: string;
  legal_address: string;
  website: string;
  contact_person: string;
  documents: string[];
  status: CompanyVerificationStatus;
  /** Причина отклонения (приходит как reason / rejection_reason). */
  reason?: string | null;
  rejection_reason?: string | null;
  created_at: string;
  updated_at?: string | null;
  reviewed_at?: string | null;
  reviewed_by?: string | null;
}

/** Ответ GET /api/companies/:id/verification. */
export interface CompanyVerificationInfo {
  request: CompanyVerificationRequest | null;
  status: CompanyVerificationStatus;
}

/** Строка очереди/истории верификации в админке. */
export interface CompanyVerificationAdminItem extends CompanyVerificationRequest {
  company_name?: string;
  company_slug?: string;
  company_logo?: string;
  company_status?: string;
  owner_name?: string;
  owner_email?: string;
  company?: Partial<Company> | null;
  reviewed_by_name?: string | null;
}

/** Детали заявки в админке: реквизиты + данные компании. */
export interface CompanyVerificationDetail {
  request: CompanyVerificationRequest;
  company: Partial<Company> | null;
  owner?: Partial<Profile> | null;
}

// ===================== Поддомены магазинов (модерация) =====================

/** Статус заявки на поддомен магазина. */
export type ShopDomainStatus = 'none' | 'pending' | 'approved' | 'rejected';

/** Поддомен магазина из ответа GET /api/services/domain/my. */
export interface ShopDomain {
  subdomain: string;
  name?: string;
  mode: 'rent' | 'buy';
  status?: string;
  expires_at: string | null;
}

/** Заявка на поддомен (POST /api/services/domain/buy → { request, status }). */
export interface ShopDomainRequest {
  id: string;
  company_id: string;
  /** Имя поддомена без зоны (compat: может приходить как subdomain). */
  name: string;
  subdomain?: string;
  mode: 'rent' | 'buy';
  status: ShopDomainStatus;
  /** Причина отклонения (compat: rejection_reason / reason). */
  reject_reason: string | null;
  created_at: string;
  updated_at?: string | null;
  reviewed_at?: string | null;
  reviewed_by?: string | null;
}

/** Ответ GET /api/services/domain/my и GET /api/services/domain/request. */
export interface ShopDomainInfo {
  domain: ShopDomain | null;
  request: ShopDomainRequest | null;
  status: ShopDomainStatus;
}

/** Ответ POST /api/services/domain/buy. */
export interface ShopDomainPurchaseResult extends ShopDomainInfo {
  order?: { id: string } | null;
}

/** Строка очереди/истории заявок на поддомены в админке. */
export interface AdminDomainItem extends ShopDomainRequest {
  company?: Partial<Company> | null;
  company_name?: string;
  company_slug?: string;
  company_logo?: string;
  owner_name?: string;
  owner_email?: string;
  reviewed_by_name?: string | null;
}

/** Детали заявки на поддомен в админке. */
export interface AdminDomainDetail {
  request: ShopDomainRequest;
  company: Partial<Company> | null;
  owner?: Partial<Profile> | null;
}

export interface AdminDomainListResult {
  requests: AdminDomainItem[];
  total: number;
}

/** Активное рекламное размещение магазина (личный кабинет). */
export interface ShopPromotion {
  id: string;
  company_id: string;
  order_id: string | null;
  user_id: string | null;
  starts_at: string;
  expires_at: string;
  last_shown_at: string | null;
  show_count: number;
  status: 'active' | 'expired' | 'cancelled';
  created_at: string;
  updated_at: string;
  company_name?: string;
  company_slug?: string;
  company_logo?: string;
  service_name?: string;
  service_price?: number | string;
}

export interface CompanyStory {
  id: string;
  company_id: string;
  media_url: string;
  media_type: 'image' | 'video';
  caption: string;
  cover_image?: string;
  /** Привязанный товар — карточка в ленте шопсов. */
  listing_id?: string | null;
  expires_at: string;
  is_active: boolean;
  /**
   * Товар закончился: шопс остаётся витриной, но писать продавцу
   * незачем. Переключается владельцем и модератором с правом
   * can_manage_stories.
   */
  is_out_of_stock?: boolean;
  views: number;
  created_at: string;
  companies?: Company;
}

export interface CompanyPost {
  id: string;
  company_id: string;
  title: string;
  content: string;
  media_urls: string[];
  is_pinned: boolean;
  views: number;
  created_at: string;
  updated_at: string;
}

export interface CompanySubscriber {
  id: string;
  user_id: string;
  company_id: string;
  created_at: string;
}

/**
 * Внутренняя категория магазина (миграция 102).
 * Отличается от глобальной Category: живёт внутри витрины компании
 * и используется только для группировки товаров магазина.
 */
export interface CompanyCategory {
  id: string;
  company_id: string;
  name: string;
  slug?: string | null;
  sort_order?: number;
  products_count?: number;
  created_at?: string;
  updated_at?: string;
}

/**
 * Публичные данные витрины из GET /api/companies/:id/shop.
 * Бэкенд может расширять ответ — все поля необязательны.
 */
export type CompanyShopInfo = Partial<Company>;

export interface Profile {
  id: string;
  email: string;
  name: string;
  phone: string;
  role: UserRole;
  business_name: string | null;
  business_logo: string | null;
  business_description: string | null;
  is_blocked: boolean;
  created_at: string;
  rating?: number;
  verified?: boolean;
  // Сервер (/auth/me, getUserById) отдаёт колонку БД как `email_verified`.
  // Раньше её не было в типе, хотя бэкенд её всегда присылал.
  email_verified?: boolean;
  phone_verified?: boolean;
  balance?: number;
  held_amount?: number;
  bonus_balance?: number;
  birthday?: string | null;
  /** Страйки за подтверждённые жалобы (автоблокировка при лимите). */
  strikes?: number;
  /** Запрошено удаление аккаунта: удалится через 30 дней, можно отменить. */
  deletion_requested_at?: string | null;
  /** Подписчики профиля и подписан ли текущий зритель (GET /profiles/:id). */
  subscribers_count?: number;
  subscribed?: boolean;
}

export interface AdminUser extends Profile {
  verified: boolean;
  phone_verified: boolean;
  rating: number;
  balance: number;
  held_amount: number;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  icon: string;
  parent_id: string | null;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  is_paid?: boolean;
  has_safe_deal?: boolean;
  required?: boolean;
  filters?: unknown[];
  /** Классификация: материализованный путь, глубина, настройки уровней. */
  path?: string | null;
  depth?: number;
  levels?: Array<Record<string, unknown>>;
  is_archived?: boolean;
  updated_at?: string;
}

export type ListingStatus = 'pending' | 'active' | 'boosted' | 'blocked' | 'completed' | 'draft';
export type ListingCondition = '' | 'new' | 'used';
export type ListingType = 'regular' | 'auction';
export type AuctionStatus = 'pending' | 'active' | 'completed' | 'cancelled' | 'expired' | 'failed_reserve' | 'pending_payment';
export type AuctionDealStatus = 'none' | 'awaiting_ship' | 'shipped' | 'awaiting_confirm' | 'completed' | 'refunded' | 'cancelled';

export interface Auction {
  id: string;
  ad_id: string;
  title: string;
  slug: string;
  images: string[];
  description?: string;
  city?: string;
  currency: string;
  seller_id: string;
  seller_name?: string;
  start_price: number;
  current_price: number;
  min_step: number;
  buy_now_price: number | null;
  reserve_price: number | null;
  start_time: string;
  end_time: string;
  auto_extend: boolean;
  auto_extend_minutes: number;
  status: AuctionStatus;
  deal_status: AuctionDealStatus;
  winner_id: string | null;
  bids_count: number;
  leader: { user_id: string; name: string } | null;
  reserve_reached: boolean;
  ship_deadline?: string | null;
  confirm_deadline?: string | null;
  payment_deadline?: string | null;
  created_at: string;
  updated_at: string;
  fees: AuctionFees;
}

export interface Bid {
  id: string;
  user_id: string;
  amount: number;
  created_at: string;
  bidder_name: string;
}

export interface AuctionDeal extends Auction {
  viewer_is_seller?: boolean;
  viewer_is_winner?: boolean;
}

export interface AuctionTransaction {
  id: string;
  auction_id: string;
  user_id: string | null;
  amount: number;
  type: 'reserve' | 'charge' | 'release' | 'refund' | 'transfer';
  status: 'pending' | 'completed' | 'failed';
  description: string;
  created_at: string;
}

export interface AuctionTier {
  from: number;
  to: number | null;
  percent: number;
}

export interface AuctionFees {
  seller_commission: number;
  seller_net: number;
  buyer_platform_fee: number;
  buyer_total: number;
  commission_tiers: AuctionTier[];
  bid_deposit: number;
  remaining_to_pay: number;
}

export interface AuctionSettings {
  id: number;
  enabled: boolean;
  listing_fee_type: 'fixed' | 'percent';
  listing_fee_value: number;
  commission_tiers: AuctionTier[];
  buyer_platform_fee: number;
  buyer_platform_fee_daily_limit: number;
  free_listings_per_month: number;
  bid_deposit_amount: number;
  min_step_percent: number;
  auto_extend_minutes: number;
  auto_confirm_days: number;
  ship_days: number;
}

/**
 * Фильтр категории: описание поля, по которому объявление можно уточнить
 * («2 комнаты», «от 40 м²», «марка BMW»). Определяется в админке/миграциях,
 * хранится в category_filters, заполняется при публикации объявления.
 */
export type CategoryFilterType =
  | 'select'
  | 'multiselect'
  | 'number'
  | 'range'
  | 'checkbox'
  | 'text'
  | 'date'
  | 'dictionary'
  | 'color'
  | 'vin'
  | 'state_number'
  | 'switch'
  | 'address'
  | 'coordinates';

export interface CategoryFilterOption {
  value: string;
  label: string;
}

export interface CategoryFilter {
  id: string;
  category_id?: string;
  key: string;
  label: string;
  type: CategoryFilterType;
  options: CategoryFilterOption[];
  unit: string | null;
  placeholder: string | null;
  min_value: number | null;
  max_value: number | null;
  is_required: boolean;
  is_filterable: boolean;
  sort_order: number;
  /** Сколько подкатегорий родителя имеют этот фильтр (только для ответа по родителю). */
  scopes?: number;
  /** Фильтр общий минимум для двух подкатегорий — его не прячем по умолчанию. */
  is_shared?: boolean;
  dict_id?: string | null;
  dict_key?: string | null;
  show_in_form?: boolean;
  show_in_card?: boolean;
  is_sortable?: boolean;
  depends_on?: Array<{ key: string; value?: string }>;
  sensitive_kind?: 'vin' | 'state_number' | null;
  scope?: 'category' | 'subtree';
}

/** Значение фильтра у конкретного объявления (приходит в карточке). */
export interface ListingFilterValue {
  id: string;
  key: string;
  label: string;
  type: CategoryFilterType;
  unit: string | null;
  value: string | number | null;
  value_label: string;
  show_in_card?: boolean;
  is_sortable?: boolean;
  dict_item_id?: string | null;
}

export interface Listing {
  id: string;
  title: string;
  slug: string;
  description: string;
  price: number;
  /** Прежняя цена до снижения: показывается зачёркнутой, если больше price. */
  old_price?: number | null;
  currency: string;
  category_id: string | null;
  /** Сценарий, под которым объявление опубликовано (для старых записей может быть null). */
  scenario_key?: string | null;
  scenario_version?: number | null;
  city: string;
  district: string | null;
  images: string[];
  video_url?: string;
  /** Медиа шопса, привязанное к товару (видео/сторис). */
  story_media_url?: string | null;
  status: ListingStatus;
  user_id: string;
  phone: string | null;
  hide_phone: boolean;
  views_count: number;
  condition: ListingCondition;
  is_featured: boolean;
  featured_until: string | null;
  is_highlighted?: boolean;
  highlighted_until?: string | null;
  is_urgent?: boolean;
  urgent_until?: string | null;
  filters?: ListingFilterValue[];
  /** VIN/госномер: покупателю отдаются только замаскированные заглушки. */
  sensitive?: Record<string, { label: string; value: string; masked: boolean }>;
  created_at: string;
  updated_at: string;
  lat?: number | null;
  lng?: number | null;
  profiles?: Profile;
  categories?: Category;
  company_id?: string | null;
  /** Slug компании-продавца (для объявлений магазина). */
  company_slug?: string | null;
  /** Роль продавца: `business` — объявление компании. */
  seller_role?: string | null;
  companies?: Company;
  type?: ListingType;
  /** Товар создан внутри шопса — в ленте объявлений не показывается. */
  is_shop_product?: boolean;
  /** Внутренняя категория магазина (миграция 102). */
  company_category_id?: string | null;
  company_category?: CompanyCategory | null;
  auction_id?: string | null;
  auction_current_price?: number | null;
  auction_buy_now?: number | null;
  auction_end_time?: string | null;
  auction_status?: AuctionStatus | null;
  auction?: Auction;
}

export interface Favorite {
  id: string;
  user_id: string;
  listing_id: string;
  created_at: string;
  listings?: Listing;
}

export interface CartItem {
  id: string;
  quantity: number;
  created_at: string;
  listing: {
    id: string;
    title: string;
    slug: string;
    price: number;
    currency: string;
    images: string[];
    status: string;
    seller_id: string;
    seller_name: string | null;
  };
}

export interface CheckoutResponse {
  orders: Order[];
  total: number;
}

export type ConversationType = 'personal' | 'order' | 'support';
export type TicketStatus = 'open' | 'answered' | 'closed';

export interface Conversation {
  id: string;
  listing_id: string | null;
  ad_id?: string | null;
  buyer_id: string | null;
  seller_id: string | null;
  conversation_type?: ConversationType;
  order_id?: string | null;
  is_support?: boolean;
  is_auction_chat?: boolean;
  auction_id?: string | null;
  auction?: AuctionDeal | null;
  subject?: string | null;
  ticket_status?: TicketStatus;
  assigned_operator_id?: string | null;
  assigned_operator_name?: string | null;
  ticket_priority?: 'low' | 'normal' | 'high' | 'urgent';
  ticket_category?: string;
  created_at: string;
  listings?: Listing;
  listing?: {
    id: string;
    title: string;
    slug: string;
    price: number;
    currency?: string;
    images: string[];
    description?: string;
    city?: string;
    category_name?: string;
    category_icon?: string;
  } | null;
  buyer?: Profile;
  seller?: Profile;
  other_participant?: Profile | null;
  last_message?: string | null;
  last_message_at?: string | null;
  unread_count?: number;
  /** Текст первого сообщения в диалоге — показывается «шапкой» над списком сообщений. */
  first_message?: string | null;
  /** Есть ли в диалоге голосовое сообщение — отмечаем в списке диалогов. */
  has_voice?: boolean;
}

export interface Attachment {
  id: string;
  message_id: string;
  file_path: string;
  file_name: string;
  mime_type: string;
  size: number;
  /** Длительность голосового в секундах; у картинок и документов — null. */
  duration_seconds?: number | null;
  created_at: string;
}

export interface Message {
  id: string;
  conversation_id: string;
  sender_id: string;
  sender_type?: 'user' | 'admin';
  body: string;
  read_at: string | null;
  created_at: string;
  attachments?: Attachment[];
  sender_name?: string;
  /** Сообщение сгенерировал AI-помощник магазина (бейдж «AI» в чате). */
  is_ai?: boolean;
}

export interface Notification {
  id: string;
  user_id: string;
  type: string;
  title: string;
  message: string;
  link: string;
  read: boolean;
  created_at: string;
}

export interface NotificationSettings {
  email: boolean;
  // Каналы telegram/max сняты с сервера вместе с колонками в БД.
  // Сервер вернёт { email, site }, поэтому в типе их нет намеренно:
  // иначе панель предлагала бы переключатели, которые не сохранятся.
  site: boolean;
}

export interface AdminNotificationSettings {
  admin_email: boolean;
  admin_telegram: boolean;
  admin_site: boolean;
}

export interface SiteSettings {
  id: number;
  site_name: string;
  logo: string | null;
  contact_name: string;
  contact_inn: string;
  contact_email: string;
  contact_phone: string;
  rules: string;
  hero_title: string;
  hero_subtitle: string;
  require_email_verification?: boolean;
  map_provider?: string;
  analytics_head?: string;
  analytics_body?: string;
  online_consultant_code?: string;
  telegram_bot_token?: string;
  telegram_admin_chat_id?: string;
  max_bot_token?: string;
  max_admin_chat_id?: string;
  sms_provider?: string;
  delivery_provider?: string;
  // SMTP / почтовые настройки
  smtp_host?: string;
  smtp_port?: number;
  smtp_secure?: string;
  smtp_user?: string;
  smtp_pass?: string;
  smtp_from_email?: string;
  smtp_from_name?: string;
  mail_enabled?: boolean;
  /** Глобальный включатель услуги поддоменов магазинов (покупка/аренда). */
  shop_domains_enabled?: boolean;
  /** Безопасные сделки (escrow). Выключено — сделки и споры скрыты, выплаты запрещены. */
  safe_deals_enabled?: boolean;
  /** Умный поиск: разбиение на слова, синонимы, релевантность. */
  search_smart_enabled?: boolean;
  /** Нечёткий поиск (опечатки) через pg_trgm. */
  search_typo_tolerance?: boolean;
  /** Минимальная длина слова запроса, которое учитывается поиском. */
  search_min_query_length?: number;
  /** Синонимы: {"телефон": ["смартфон", "мобильник"]}. */
  search_synonyms?: Record<string, string[]> | string;
  social_links?: SocialLink[];
  updated_at: string;
}

export interface Promotion {
  id: string;
  name: string;
  slug: string;
  description: string;
  price: number;
  duration_days: number;
  color: string;
  sort_order: number;
  is_active: boolean;
}

export interface ListingPromotion {
  id: string;
  listing_id: string;
  promotion_id: string;
  user_id: string;
  expires_at: string | null;
  created_at: string;
}

// ===================== Balance / Wallet =====================
export interface Profile {
  // balance & held added to the existing Profile interface (auth returns them)
  balance?: number;
  held_amount?: number;
}

export type OrderType = 'physical' | 'digital' | 'service' | 'rent' | 'booking';
export type OrderStatus = 'pending' | 'in_progress' | 'completed' | 'cancelled' | 'disputed' | 'refunded';
export type PaymentStatus = 'pending' | 'held' | 'released' | 'refunded';

export interface OrderTransaction {
  id: string;
  order_id: string | null;
  type: 'hold' | 'release' | 'refund' | 'manual' | 'topup' | 'withdrawal';
  amount: number;
  from_user_id: string | null;
  to_user_id: string | null;
  status: string;
  reference: string;
  comment: string;
  created_at: string;
}

export interface Order {
  id: string;
  listing_id: string | null;
  buyer_id: string;
  seller_id: string;
  order_type: OrderType;
  title: string;
  description: string;
  price: number;
  currency: string;
  status: OrderStatus;
  payment_status: PaymentStatus;
  auto_confirm_days: number;
  buyer_confirmed: boolean;
  seller_confirmed: boolean;
  confirm_deadline: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  cancelled_at: string | null;
  is_buyer?: boolean;
  is_seller?: boolean;
  listing?: { id: string; title: string; slug: string; price: number; images: string[] } | null;
  seller?: Profile | null;
  buyer?: Profile | null;
  history?: OrderTransaction[];
  conversation_id?: string | null;
  dispute?: {
    id: string;
    reason: string;
    status: string;
    resolution: string;
    created_at: string;
    resolved_at: string | null;
  } | null;
}

export interface Dispute {
  id: string;
  order_id: string | null;
  auction_id?: string | null;
  buyer_id: string | null;
  seller_id: string | null;
  chat_id?: string | null;
  admin_id?: string | null;
  reason: string;
  status: string;
  decision?: string;
  decision_winner?: 'buyer' | 'seller' | null;
  created_at: string;
  updated_at?: string;
  resolved_at: string | null;
  order_title?: string;
  price?: number;
  currency?: string;
  buyer_name?: string;
  seller_name?: string;
  auction_title?: string;
  auction_slug?: string;
  auction_id_ref?: string | null;
  images?: string[];
  conv_id?: string | null;
  timers?: Array<{ id: string; timer_end: string; timer_start: string; reminded: boolean }>;
}

export interface PaymentProvider {
  id: string;
  code: 'yoomoney' | 'yookassa' | 'robokassa' | 'tbank' | 'lava';
  name: string;
  enabled: boolean;
  test_mode: boolean;
  config: LegacyAnyRecord;
  created_at: string;
  updated_at: string;
}

export interface PaymentTransaction {
  id: string;
  user_id: string;
  provider_id: string | null;
  amount: number;
  currency: string;
  status: 'pending' | 'paid' | 'failed' | 'canceled';
  external_id: string;
  created_at: string;
  paid_at: string | null;
  provider_name?: string;
  provider_code?: string;
}

// ===================== Reviews (Этап 2) =====================

export type ReviewTargetType = 'user' | 'company' | 'listing';

export interface Review {
  id: string;
  reviewer_id: string;
  target_user_id: string | null;
  company_id: string | null;
  listing_id: string | null;
  title: string;
  rating: number;
  comment: string;
  status: 'visible' | 'hidden' | 'deleted';
  response: string | null;
  responded_at: string | null;
  responded_by: string | null;
  created_at: string;
  updated_at: string;
  reviewer_name?: string;
  complaints_count?: number;
  company_name?: string;
  listing_title?: string;
}

export interface ReviewComplaint {
  id: string;
  review_id: string;
  reporter_id: string;
  reason: string;
  comment: string;
  status: 'open' | 'dismissed' | 'hidden' | 'deleted';
  resolved_at: string | null;
  resolved_by: string | null;
  created_at: string;
  reporter_name?: string;
  rating?: number;
  review_comment?: string;
  review_status?: string;
  target_user_id?: string | null;
  company_id?: string | null;
  listing_id?: string | null;
}

/** Типы целей единой жалобы (POST /api/complaints). */
export type ComplaintTargetType =
  | 'listing'
  | 'product'
  | 'message'
  | 'store'
  | 'story'
  | 'story_reply'
  | 'review'
  | 'user'
  | 'auction'
  | 'conversation';

/** Действия модератора по жалобе (POST /api/operator/complaints/:id/resolve). */
export type ComplaintAction =
  | 'dismiss'
  | 'warn'
  | 'ban'
  | 'delete_listing'
  | 'block_store'
  | 'delete_message'
  | 'hide_story'
  | 'hide_review'
  | 'delete_reply';

export interface RatingAggregate {
  target_type: ReviewTargetType;
  target_id: string;
  average: number;
  count: number;
  dist_1: number;
  dist_2: number;
  dist_3: number;
  dist_4: number;
  dist_5: number;
}

// ===================== Telegram (Этап 2) =====================

export interface TelegramAccount {
  id: string;
  profile_id: string;
  telegram_username: string;
  telegram_first_name: string;
  telegram_chat_id: string;
  is_primary: boolean;
  linked_at: string;
}

export interface TelegramTemplate {
  id: string;
  code: string;
  name: string;
  category: string;
  subject: string;
  body: string;
  is_active: boolean;
  is_system: boolean;
  variables: string[];
  created_at: string;
  updated_at: string;
}

export type BroadcastStatus =
  | 'draft'
  | 'sending'
  | 'sent'
  | 'cancelled'
  | 'failed'
  | 'partial';

export interface Broadcast {
  id: string;
  title: string;
  audience: LegacyAnyRecord;
  category: string;
  template_code: string | null;
  message: string;
  status: BroadcastStatus;
  created_by: string | null;
  created_at: string;
  started_at?: string | null;
  finished_at?: string | null;
  sent_count?: number;
  failed_count?: number;
  total_recipients?: number;
  created_by_name?: string;
}

export interface TelegramTrigger {
  id: string;
  code: string;
  name: string;
  category: string;
  template_code: string;
  is_enabled: boolean;
  cooldown_minutes: number;
  created_at: string;
  updated_at: string;
  template_name?: string;
}

export interface TelegramDeliveryLog {
  id: string;
  broadcast_id: string | null;
  profile_id: string | null;
  chat_id: string | null;
  status: 'sent' | 'failed' | 'skipped';
  error: string | null;
  created_at: string;
  profile_name?: string;
  email?: string;
}

// ===================== Компании: участники (Этап 2) =====================

export type CompanyMemberRole = 'owner' | 'moderator';

export interface CompanyMember {
  id: string;
  company_id: string;
  user_id: string;
  role: CompanyMemberRole;
  can_manage_products: boolean;
  can_manage_listings: boolean;
  can_manage_orders: boolean;
  can_manage_stories: boolean;
  can_respond_reviews: boolean;
  created_at: string;
  updated_at: string;
  name?: string;
  email?: string;
  profile_role?: UserRole;
}

// ===================== Личные сторис (Этап 2) =====================

export interface UserStory {
  id: string;
  user_id: string;
  media_url: string;
  media_type: 'image' | 'video';
  caption: string;
  cover_image?: string;
  /** Привязанный товар — карточка в ленте шопсов. */
  listing_id?: string | null;
  /** Шопс живёт 14 дней: по этому полю показываем остаток и продлеваем. */
  expires_at: string;
  /** Напоминание об окончании срока уже уходило — второй раз не шлём. */
  expiry_notified_at?: string | null;
  is_active: boolean;
  views: number;
  created_at: string;
  user_name?: string;
  avatar?: string;
}

/** Элемент ленты шопсов (GET /api/shops/feed). */
export interface ShopFeedItem {
  id: string;
  kind: 'user' | 'company';
  media_url: string;
  media_type: 'image' | 'video';
  caption: string;
  cover_image?: string;
  views: number;
  created_at: string;
  owner: {
    id: string;
    name: string;
    slug: string | null;
    avatar: string;
    /** user_id владельца (для кнопки «написать продавцу»). */
    user_id: string;
    /** Зритель может отвечать от лица компании (владелец/модератор). */
    can_comment_as_company?: boolean;
  };
  product: {
    id: string;
    title: string;
    price: number;
    slug: string;
    image: string | null;
  } | null;
  likes: { count: number; liked: boolean };
  replies_count: number;
  /** Подписан ли текущий пользователь на магазин или продавца. */
  subscribed: boolean | null;
  /**
   * Товар закончился. Шопс остаётся в ленте как витрина, карточка
   * товара помечается, а кнопка «Написать продавцу» скрывается.
   * Есть только у шопсов компании — у личных состояния нет.
   */
  is_out_of_stock?: boolean;
  /** Город шопса/магазина/товара — для проверки локальных рекомендаций. */
  story_city?: string | null;
  /** Категория привязанного товара (сигнал «похожее» в рекомендациях). */
  category_id?: string | null;
  /** Магазин рекомендован администрацией. */
  is_recommended?: boolean;
  /** Текущий зритель уже смотрел этот шопс (понижается в ленте). */
  viewer_viewed?: boolean;
}

// ===================== Telegram settings (категории) =====================

export interface NotificationCategory {
  code: string;
  label: string;
  children: { code: string; label: string }[];
}

// ===================== Telegram: статус бота (админка) =====================

export interface TelegramBotStatus {
  running: boolean;
  tokenSet: boolean;
  adminChatId: boolean;
  lastError: string;
  webhookUrl: string;
  startedAt: string | null;
  stoppedAt: string | null;
  polling: boolean;
}

// ===================== Платные услуги (Этап: платные услуги) =====================

export type PaidServiceType = 'one_time' | 'subscription' | 'boost';
export type PaidServiceTarget = 'individual' | 'company' | 'package';

export interface PaidService {
  id: string;
  code: string;
  name: string;
  description: string;
  price: number;
  currency: string;
  duration_days: number;
  type: PaidServiceType;
  target: PaidServiceTarget;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
  orders_count?: number;
}

/** Заказ услуги компанией (company_service_orders). */
export interface CompanyServiceOrder {
  id: string;
  company_id: string;
  service_id: string;
  profile_id: string | null;
  status: 'active' | 'pending' | 'expired' | 'cancelled';
  price: number;
  starts_at: string;
  expires_at: string;
  created_at: string;
  code?: string;
  name?: string;
  description?: string;
  type?: PaidServiceType;
  currency?: string;
}

/** Заказ услуги физлицом (user_service_orders). */
export interface UserServiceOrder {
  id: string;
  user_id: string;
  service_id: string;
  listing_id: string | null;
  status: 'active' | 'pending' | 'expired' | 'cancelled';
  price: number;
  starts_at: string;
  expires_at: string;
  created_at: string;
  code?: string;
  name?: string;
  type?: PaidServiceType;
  target?: PaidServiceTarget;
  listing_title?: string;
}

/** Компания, где пользователь — владелец или модератор (GET /api/companies/my). */
export interface MyCompany {
  id: string;
  user_id: string;
  name: string;
  slug: string;
  logo: string;
  role: 'owner' | 'moderator';
  is_owner?: boolean;
  can_manage_products?: boolean;
  can_manage_listings?: boolean;
  can_manage_orders?: boolean;
  can_manage_stories?: boolean;
  can_respond_reviews?: boolean;
  status?: 'pending' | 'active' | 'rejected';
  is_active?: boolean;
  is_verified?: boolean;
  verification_status?: CompanyVerificationStatus;
  verified_at?: string | null;
  rating?: number;
  cover_image?: string;
  description?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  address?: string | null;
  city?: string | null;
  working_hours?: Record<string, string> | null;
  social_links?: SocialLink[] | null;
}

// ===================== Форум и роли команды =====================

export interface ForumCategory {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  icon: string;
  sort_order: number;
  is_active: boolean;
  topics_count: number;
  posts_count: number;
}

export interface ForumTopic {
  id: string;
  category_id: string;
  author_id: string;
  title: string;
  is_pinned: boolean;
  is_closed: boolean;
  views: number;
  created_at: string;
  updated_at: string;
  author_name?: string;
  author_avatar?: string;
  author_business_name?: string;
  category_name?: string;
  category_slug?: string;
  posts_count?: number;
  last_post_at?: string;
  category?: Pick<ForumCategory, 'id' | 'slug' | 'name' | 'icon'> | null;
}

export interface ForumPost {
  id: string;
  topic_id: string;
  author_id: string;
  body: string;
  is_first: boolean;
  created_at: string;
  updated_at: string;
  author_name?: string;
  author_avatar?: string;
  author_business_name?: string;
}

export interface TeamRole {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  permissions: string[];
  is_system?: boolean;
}

export interface TeamMember {
  id: string;
  user_id: string;
  role_id: string;
  scope_type: string;
  scope_id: string | null;
  created_at: string;
  user_name?: string;
  user_email?: string;
  user_avatar?: string;
  user_role?: string;
  role_slug?: string;
  role_name?: string;
  permissions?: string[] | unknown;
}

export interface AccessInfo {
  roles: Array<{ slug: string; name: string; permissions: string[] }>;
  permissions: string[];
}
