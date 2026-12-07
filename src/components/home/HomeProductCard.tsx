import { Heart, MapPin, Star } from 'lucide-react';
import type { Listing } from '@/lib/types';
import { formatPrice } from '@/lib/utils';
import { useAuth } from '@/lib/auth';
import { useFavorites } from '@/hooks/useFavorites';
import { redirectToAuthCurrent } from '@/lib/router';

interface HomeProductCardProps {
  listing: Listing;
  badgeLabel?: string;
  badgeVariant?: 'vip' | 'new';
}

export function HomeProductCard({ listing, badgeLabel, badgeVariant = 'new' }: HomeProductCardProps) {
  const { user } = useAuth();
  const { isFavorite, toggle } = useFavorites();
  const img = listing.images?.[0];
  const href = listing.type === 'auction' ? `/auction/${listing.slug}` : `/product/${listing.slug}`;
  const price = listing.type === 'auction' ? formatPrice(listing.auction_current_price ?? listing.price, listing.currency) : formatPrice(listing.price, listing.currency);
  const fav = isFavorite(listing.id);

  async function onFav(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (!user) { redirectToAuthCurrent(); return; }
    await toggle(listing.id).catch(() => {});
  }

  return (
    <div className="group relative h-full overflow-hidden rounded-2xl border border-[#E9EFF9] bg-white shadow-[0_2px_12px_rgba(16,28,51,0.05)] transition-shadow hover:shadow-[0_8px_24px_rgba(46,90,172,0.10)]">
      <a href={href} className="flex h-full flex-col no-underline">
        <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#F0F4FA]">
          {img ? (
            <img src={img} alt={listing.title} loading="lazy" className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-[13px] text-[#7A8595]">Нет фото</div>
          )}
          {badgeLabel && (
            <span className={`absolute left-2 top-2 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wide ${badgeVariant === 'vip' ? 'bg-white/95 text-[#12264A]' : 'bg-[#E3ECFB] text-[#2E5AAC]'}`}>
              {badgeVariant === 'vip' && <Star size={10} className="fill-current" />}
              {badgeLabel}
            </span>
          )}
        </div>
        <div className="flex flex-1 flex-col p-3">
          <div className="text-[15px] font-bold text-[#101828]">{price}</div>
          <h3 className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-[#3A4556]">{listing.title}</h3>
          <div className="mt-auto pt-1.5 flex items-center gap-1 text-[12px] text-[#7A8595]">
            <MapPin size={12} className="shrink-0" />
            <span className="truncate">{listing.city || 'Местоположение не указано'}</span>
          </div>
        </div>
      </a>
      <button
        onClick={onFav}
        aria-label={fav ? 'Убрать из избранного' : 'В избранное'}
        className="absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-full bg-white shadow-[0_2px_10px_rgba(16,28,51,0.10)]"
      >
        <Heart size={15} className={fav ? 'fill-[#2E5AAC] text-[#2E5AAC]' : 'text-[#7A8595]'} />
      </button>
    </div>
  );
}
