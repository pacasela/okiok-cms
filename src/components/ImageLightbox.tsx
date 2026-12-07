import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';

interface ImageLightboxProps {
  /** Адреса картинок одной группы (обычно одно сообщение). */
  images: string[];
  /** Индекс открытой картинки. */
  index: number;
  onIndexChange: (next: number) => void;
  onClose: () => void;
}

/**
 * Просмотр картинки на весь экран прямо в чате, без перехода на отдельную
 * страницу. Если картинок несколько — листание стрелками, свайпом и
 * клавишами, счётчик «2 / 5» и скачивание.
 */
export function ImageLightbox({ images, index, onIndexChange, onClose }: ImageLightboxProps) {
  const touchX = useRef<number | null>(null);
  const [loaded, setLoaded] = useState(false);

  const many = images.length > 1;
  const prev = useCallback(() => {
    if (!many) return;
    onIndexChange((index - 1 + images.length) % images.length);
    setLoaded(false);
  }, [index, images.length, many, onIndexChange]);
  const next = useCallback(() => {
    if (!many) return;
    onIndexChange((index + 1) % images.length);
    setLoaded(false);
  }, [index, images.length, many, onIndexChange]);

  // Esc / стрелки работают, пока просмотрщик открыт.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft') prev();
      else if (e.key === 'ArrowRight') next();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, prev, next]);

  // Фон под просмотрщиком не должен прокручиваться.
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  const src = images[index];

  return (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/95"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Просмотр изображения"
    >
      <button
        onClick={onClose}
        aria-label="Закрыть"
        className="absolute right-3 top-3 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
      >
        <X size={20} />
      </button>

      {many && (
        <>
          <span className="absolute left-4 top-4 z-10 rounded-full bg-white/10 px-2.5 py-1 text-xs tabular-nums text-white/90">
            {index + 1} / {images.length}
          </span>
          <button
            onClick={(e) => { e.stopPropagation(); prev(); }}
            aria-label="Предыдущая"
            className="absolute left-2 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
          >
            <ChevronLeft size={24} />
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); next(); }}
            aria-label="Следующая"
            className="absolute right-2 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
          >
            <ChevronRight size={24} />
          </button>
        </>
      )}

      {/* Клик по самой картинке не закрывает окно — только по фону. */}
      <img
        key={src}
        src={src}
        alt=""
        onClick={(e) => e.stopPropagation()}
        onLoad={() => setLoaded(true)}
        onTouchStart={(e) => { touchX.current = e.touches[0]?.clientX ?? null; }}
        onTouchEnd={(e) => {
          const end = e.changedTouches[0]?.clientX ?? null;
          if (touchX.current === null || end === null) return;
          const dx = end - touchX.current;
          touchX.current = null;
          if (Math.abs(dx) < 45) return;
          if (dx > 0) prev();
          else next();
        }}
        draggable={false}
        className={
          'max-h-[92vh] max-w-full select-none object-contain transition-opacity ' +
          (loaded ? 'opacity-100' : 'opacity-0')
        }
      />
    </div>
  );
}