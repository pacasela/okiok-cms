/* eslint-disable react-refresh/only-export-components -- rule only affects dev Fast Refresh; splitting exports is a separate refactor */
import { memo, useEffect, useRef, useState, type MouseEvent } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Heart, MapPin, ImageOff, Store } from 'lucide-react';
import type { Listing } from '@/lib/types';
import { formatPrice, formatDate, cn } from '@/lib/utils';
import { navigate, redirectToAuthCurrent } from '@/lib/router';
import { useAuth } from '@/lib/auth';
import { useFavorites } from '@/hooks/useFavorites';
import { BADGE_STYLES, NEW_LISTING_DAYS, type BadgeStyle } from '@/constants';

interface ListingCardProps {
  listing: Listing;
  /** Дополнительные классы (например, фиксированная ширина в слайдере). */
  className?: string;
}

/** Новое ли объявление (в пределах NEW_LISTING_DAYS дней с момента публикации). */
function isRecent(listing: Listing): boolean {
  const DAY = 86_400_000;
  const created = new Date(listing.created_at).getTime();
  return Number.isFinite(created) && Date.now() - created < NEW_LISTING_DAYS * DAY;
}

/**
 * Вычисляет бейджи для карточки из реальных данных объявления.
 *  - СРОЧНО (красный) — объявление поднято (boosted) в выдаче
 *  - НОВОЕ (зелёный)  — размещено за последние N дней
 *  - ТОРГ (синий)     — цена договорная (price <= 0)
 *  - VIP (градиент)   — платное выделение
 *  - АУКЦИОН (фиолет) — торги
 */
export function getListingBadges(listing: Listing): BadgeStyle[] {
  const badges: BadgeStyle[] = [];
  if (listing.type === 'auction') badges.push(BADGE_STYLES.auction);
  if (listing.is_urgent || listing.status === 'boosted') badges.push(BADGE_STYLES.urgent);
  if (listing.is_featured) badges.push(BADGE_STYLES.vip);
  // Бейдж «ВЫДЕЛЕНО» убран: выделение остаётся цветом карточки.
  if (isRecent(listing)) badges.push(BADGE_STYLES.new);
  if (listing.price <= 0) badges.push(BADGE_STYLES.trade);
  return badges;
}

/**
 * ListingCard — карточка объявления шаблона:
 * фото 1.67:1, бейдж слева, сердечко справа, цена, название, город · время.
 *
 * Вся карточка — кнопка `.card-main`, поэтому клик и клавиатура работают
 * одинаково. Избранное — отдельная кнопка поверх фото (не вложена в кнопку).
 */
export const ListingCard = memo(function ListingCard({ listing, className }: ListingCardProps) {
  const { user } = useAuth();
  const { isFavorite, toggle } = useFavorites();
  const reduceMotion = useReducedMotion();
  const [burstKey, setBurstKey] = useState(0);
  const [bursting, setBursting] = useState(false);
  const burstTimer = useRef<number | null>(null);

  useEffect(() => () => {
    if (burstTimer.current) window.clearTimeout(burstTimer.current);
  }, []);

  async function toggleFav(e: MouseEvent) {
    e.stopPropagation();
    if (!user) {
      redirectToAuthCurrent();
      return;
    }
    const was = isFavorite(listing.id);
    const next = await toggle(listing.id).catch(() => was);
    if (!was && next && !reduceMotion) {
      setBurstKey((k) => k + 1);
      setBursting(true);
      if (burstTimer.current) window.clearTimeout(burstTimer.current);
      burstTimer.current = window.setTimeout(() => setBursting(false), 450);
    }
  }

  const img = listing.images?.[0];
  const price =
    listing.type === 'auction'
      ? formatPrice(listing.auction_current_price ?? listing.price, listing.currency)
      : formatPrice(listing.price, listing.currency);
  // «Старая цена» показывается только при реальном снижении.
  const oldPrice =
    listing.type !== 'auction' && Number(listing.old_price) > Number(listing.price)
      ? formatPrice(Number(listing.old_price), listing.currency)
      : null;
  const badges = getListingBadges(listing);
  const href = listing.type === 'auction' ? `/auction/${listing.slug}` : `/product/${listing.slug}`;
  const fav = isFavorite(listing.id);
  // Значения приходят из единого реестра category_filters: сервер уже
  // ограничивает их сценарным card_fields/show_in_card и сортирует.
  const facts = (listing.filters ?? [])
    .filter((f) => f.show_in_card !== false && f.value_label)
    .slice(0, 3);

  return (
    <article
      className={cn(
        'ok-listing-card',
        listing.companies?.slug && 'ok-listing-card--company',
        listing.is_highlighted && 'ok-listing-card--highlighted',
        listing.is_featured && 'ok-listing-card--vip',
        className,
      )}
    >
      <button type="button" className="ok-card-main" onClick={() => navigate(href)}>
        <div className="ok-card-image">
          {img ? (
            <img src={img} alt={listing.title} loading="lazy" decoding="async" />
          ) : (
            <span className="ok-empty-image">
              <ImageOff size={30} />
            </span>
          )}
          {badges.length > 0 && (
            <span className="ok-card-badges">
              {badges.map((badge) => (
                <span className="ok-card-badge" key={badge.label}>{badge.label}</span>
              ))}
            </span>
          )}
        </div>

        <div className="ok-card-content">
          <div className="ok-card-price">
            {oldPrice && <span className="ok-price-old">{oldPrice}</span>}
            {price}
          </div>
          <div className="ok-card-title">{listing.title}</div>
          {facts.length > 0 && (
            <div className="ok-card-facts">
              {facts.map((fact) => {
                const value = fact.unit && !String(fact.value_label).includes(fact.unit)
                  ? `${fact.value_label} ${fact.unit}`
                  : String(fact.value_label);
                return (
                  <span className="ok-card-fact" key={fact.id || fact.key} title={`${fact.label}: ${value}`}>
                    {value}
                  </span>
                );
              })}
            </div>
          )}
          <div className="ok-card-meta">
            {listing.company_id ? (
              <span className="ok-seller-type ok-seller-type--company">Компания</span>
            ) : null}
            {listing.city ? (
              <>
                <MapPin />
                <span className="truncate">{listing.city}</span>
              </>
            ) : null}
            <span className="ok-time">{formatDate(listing.created_at)}</span>
          </div>
        </div>
      </button>

      <motion.button
        type="button"
        onClick={toggleFav}
        aria-label={fav ? 'Убрать из избранного' : 'В избранное'}
        aria-pressed={fav}
        className="ok-favorite-button"
        whileTap={reduceMotion ? undefined : { scale: 0.88 }}
        animate={
          bursting && !reduceMotion
            ? { scale: [1, 1.28, 0.96, 1] }
            : { scale: 1 }
        }
        transition={{ duration: 0.32, ease: 'easeOut' }}
      >
        <AnimatePresence>
          {bursting && !reduceMotion && (
            <motion.span
              key={burstKey}
              aria-hidden="true"
              initial={{ opacity: 0.45, scale: 0.4 }}
              animate={{ opacity: 0, scale: 2.4 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.45, ease: 'easeOut' }}
              style={{
                position: 'absolute',
                inset: 4,
                borderRadius: '999px',
                background: 'var(--primary)',
                pointerEvents: 'none',
              }}
            />
          )}
        </AnimatePresence>
        <span style={{ position: 'relative', display: 'inline-flex' }}>
          <Heart />
        </span>
      </motion.button>

      {listing.companies?.slug && (
        <button
          type="button"
          className="ok-card-shop-link"
          title={`Открыть магазин «${listing.companies.name}»`}
          onClick={(e) => { e.stopPropagation(); navigate(`/company/${listing.companies!.slug}`); }}
        >
          <Store />
          <span>{listing.companies.name}</span>
        </button>
      )}
    </article>
  );
});

/** Скелетон карточки — мерцающие блоки той же формы (для списков при загрузке). */
export function ListingCardSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn('ok-listing-card', className)} aria-hidden="true">
      <div className="ok-card-image skeleton" style={{ borderRadius: 0 }} />
      <div className="ok-card-content" style={{ display: 'grid', gap: 8 }}>
        <div className="skeleton" style={{ height: 18, width: '55%' }} />
        <div className="skeleton" style={{ height: 12, width: '85%' }} />
        <div className="skeleton" style={{ height: 10, width: '40%' }} />
      </div>
    </div>
  );
}
