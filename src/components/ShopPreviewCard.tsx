import { memo } from 'react';
import { Play } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ShopPreviewCardProps {
  name: string;
  avatar?: string;
  cover?: string;
  coverImage?: string;
  mediaType?: string;
  onClick?: () => void;
}

const VIDEO_RE = /\.(mp4|webm|mov|ogg)(\?|$)/i;

/**
 * Превью шопса для горизонтального ряда на главной.
 *
 * Вертикальный 9:16 — в точности как слайд в ленте, поэтому ряд читается
 * как оглавление, а не как отдельный элемент. Круглые аватарки из старой
 * карусели здесь не нужны: в ленте автор подписан под видео.
 */
export const ShopPreviewCard = memo(function ShopPreviewCard({
  name, avatar, cover, coverImage, mediaType, onClick,
}: ShopPreviewCardProps) {
  const isVideo = mediaType === 'video' || (cover != null && VIDEO_RE.test(cover));
  const displayImage = isVideo ? coverImage : cover;

  return (
    <button
      onClick={onClick}
      aria-label={`Шопс: ${name}`}
      className="group relative w-24 shrink-0 overflow-hidden rounded-2xl outline-none transition-transform duration-300 group-hover:-translate-y-0.5 group-active:scale-95"
    >
      <div className="relative aspect-[9/16] w-full overflow-hidden bg-ink-800">
        {displayImage ? (
          <img
            src={displayImage}
            alt={name}
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
          />
        ) : isVideo && cover ? (
          <video src={cover} muted playsInline preload="metadata" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-ink-800 to-ink-900 font-display text-2xl text-gold-400">
            {name[0]}
          </div>
        )}

        {isVideo && (
          <span className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/50 backdrop-blur-sm">
            <Play size={12} className="ml-0.5 text-cream-50" />
          </span>
        )}

        {/* Автор — внизу превью, как в ленте */}
        <span className="absolute inset-x-0 bottom-0 flex items-center gap-1.5 bg-gradient-to-t from-black/80 to-transparent p-1.5 pt-5">
          {avatar ? (
            <img src={avatar} alt="" className="h-4 w-4 shrink-0 rounded-full object-cover" />
          ) : (
            <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-gold-500/30 text-[8px] font-bold text-gold-300">
              {name[0]}
            </span>
          )}
          <span className="truncate text-[10px] font-medium text-cream-100/90">{name}</span>
        </span>
      </div>
    </button>
  );
});

export const ShopPreviewCardSkeleton = memo(function ShopPreviewCardSkeleton() {
  return (
    <div className="w-24 shrink-0 overflow-hidden rounded-2xl">
      <div className={cn('aspect-[9/16] w-full skeleton')} />
    </div>
  );
});
