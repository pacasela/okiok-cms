import { memo } from 'react';

interface StoryCardProps {
  name: string;
  avatar?: string;
  cover?: string;
  coverImage?: string;
  mediaType?: string;
  count?: number;
  onClick?: () => void;
}

const VIDEO_RE = /\.(mp4|webm|mov|ogg)(\?|$)/i;

export const StoryCard = memo(function StoryCard({ name, avatar, cover, coverImage, mediaType, count, onClick }: StoryCardProps) {
  const isVideo = mediaType === 'video' || (cover != null && VIDEO_RE.test(cover));
  const displayImage = isVideo ? coverImage : cover;

  return (
    <button
      onClick={onClick}
      className="group flex w-16 shrink-0 flex-col items-center gap-2 outline-none"
      aria-label={`Шопсы: ${name}`}
    >
      <span
        className="relative block h-16 w-16 rounded-full p-[2.5px] transition-transform duration-300 group-hover:scale-105 group-active:scale-95"
        style={{ background: 'linear-gradient(135deg, #4f46e5, #34d399, #ec4899)' }}
      >
        <span className="block h-full w-full overflow-hidden rounded-full border-2 border-ink-950/90 bg-ink-900">
          {displayImage ? (
            <img
              src={displayImage}
              alt={name}
              loading="lazy"
              className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-110"
            />
          ) : isVideo && cover ? (
            <video
              src={cover}
              muted
              playsInline
              preload="metadata"
              className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-110"
            />
          ) : avatar ? (
            <img src={avatar} alt="" className="h-full w-full object-cover" />
          ) : (
            <span className="flex h-full w-full items-center justify-center bg-ink-900 font-display text-lg text-coral-400">
              {name[0]}
            </span>
          )}
        </span>
        {count != null && count > 1 && (
          <span
            className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full border border-ink-950 px-1 text-[10px] font-bold text-white"
            style={{ background: 'linear-gradient(135deg, #4f46e5, #34d399, #ec4899)' }}
          >
            {count}
          </span>
        )}
      </span>

      <span className="line-clamp-2 max-w-[72px] text-center text-[11px] font-medium leading-tight text-cream-100/80 transition-colors group-hover:text-coral-400">
        {name}
      </span>
    </button>
  );
});
