import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Heart, Loader2, Play, Volume2 } from 'lucide-react';
import type { ShopFeedItem } from '@/lib/types';

interface Burst {
  id: number;
  x: number;
  y: number;
}

interface ShopSlideProps {
  item: ShopFeedItem;
  active: boolean;
  muted: boolean;
  playing: boolean;
  onTogglePlay: () => void;
  onDoubleTapLike: () => void;
  onUnmute: () => void;
  videoRefs: React.MutableRefObject<Map<string, HTMLVideoElement>>;
}

/**
 * Один кадр вертикальной ленты: видео на всю высоту экрана, прогресс-бар,
 * тап по кадру — пауза, двойной тап — лайк с «сердечком» в точке нажатия.
 */
export function ShopSlide({
  item,
  active,
  muted,
  playing,
  onTogglePlay,
  onDoubleTapLike,
  onUnmute,
  videoRefs,
}: ShopSlideProps) {
  const [progress, setProgress] = useState(0);
  const [ready, setReady] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [failed, setFailed] = useState(false);
  const [bursts, setBursts] = useState<Burst[]>([]);

  const tapTimer = useRef<number | null>(null);
  const lastTap = useRef(0);
  const burstId = useRef(0);

  // Сбрасываем локальное состояние, когда слайд уходит из кадра.
  useEffect(() => {
    if (active) return;
    setProgress(0);
    setBuffering(false);
  }, [active]);

  useEffect(() => {
    return () => {
      if (tapTimer.current) window.clearTimeout(tapTimer.current);
    };
  }, []);

  const handleTap = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!active || failed) return;
      const now = Date.now();
      if (now - lastTap.current < 280) {
        // Двойной тап: отменяем отложенную паузу и ставим лайк.
        lastTap.current = 0;
        if (tapTimer.current) {
          window.clearTimeout(tapTimer.current);
          tapTimer.current = null;
        }
        const rect = e.currentTarget.getBoundingClientRect();
        const burst: Burst = {
          id: (burstId.current += 1),
          x: e.clientX - rect.left,
          y: e.clientY - rect.top,
        };
        setBursts((prev) => [...prev.slice(-4), burst]);
        window.setTimeout(() => {
          setBursts((prev) => prev.filter((b) => b.id !== burst.id));
        }, 800);
        onDoubleTapLike();
        return;
      }
      lastTap.current = now;
      tapTimer.current = window.setTimeout(() => {
        tapTimer.current = null;
        onTogglePlay();
      }, 240);
    },
    [active, failed, onDoubleTapLike, onTogglePlay]
  );

  const seek = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const v = videoRefs.current.get(item.id);
      if (!v || !Number.isFinite(v.duration) || v.duration <= 0) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const ratio = Math.min(Math.max((e.clientX - rect.left) / rect.width, 0), 1);
      v.currentTime = ratio * v.duration;
      setProgress(ratio);
    },
    [item.id, videoRefs]
  );

  const poster = useMemo(() => item.cover_image || undefined, [item.cover_image]);
  const progressPercent = Math.min(100, Math.max(0, progress * 100));

  return (
    <div className="relative h-full w-full snap-start overflow-hidden bg-black">
      <video
        src={item.media_url}
        poster={poster}
        ref={(el) => {
          if (el) videoRefs.current.set(item.id, el);
          else videoRefs.current.delete(item.id);
        }}
        muted={muted}
        loop
        playsInline
        preload={active ? 'auto' : 'metadata'}
        className="absolute inset-0 h-full w-full object-cover"
        onLoadedMetadata={() => setReady(true)}
        onCanPlay={() => setBuffering(false)}
        onPlaying={() => setBuffering(false)}
        onWaiting={() => { if (active) setBuffering(true); }}
        onTimeUpdate={(e) => {
          const v = e.currentTarget;
          if (!v.duration) return;
          setProgress(v.currentTime / v.duration);
        }}
        onError={() => setFailed(true)}
      />

      {/* Тап-слой: pause/play и двойной клик «нравится». */}
      <div className="absolute inset-0 z-10" onPointerUp={handleTap} />

      {/* Затемнения под верхнюю панель и подпись снизу. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/70 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-64 bg-gradient-to-t from-black/85 via-black/35 to-transparent" />

      {/* Плейсхолдер, пока нет первого кадра. */}
      {!ready && !failed && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <Loader2 size={30} className="animate-spin text-cream-50/60" />
        </div>
      )}

      {failed && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center">
          <p className="text-sm text-cream-100/70">Видео не загрузилось</p>
          <button
            type="button"
            onClick={() => {
              setFailed(false);
              setReady(false);
              const v = videoRefs.current.get(item.id);
              if (v) v.load();
            }}
            className="pointer-events-auto rounded-full bg-white/15 px-4 py-1.5 text-xs font-semibold text-cream-50 backdrop-blur"
          >
            Повторить
          </button>
        </div>
      )}

      {active && (!playing || buffering) && !failed && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-black/45 backdrop-blur-sm">
            {buffering ? (
              <Loader2 size={28} className="animate-spin text-cream-50" />
            ) : (
              <Play size={28} className="ml-1 text-cream-50" />
            )}
          </div>
        </div>
      )}

      {/* Двойной тап: сердечки в точках нажатия. */}
      <AnimatePresence>
        {bursts.map((b) => (
          <motion.div
            key={b.id}
            initial={{ opacity: 0, scale: 0.4, y: 0 }}
            animate={{ opacity: 1, scale: 1.25, y: -24 }}
            exit={{ opacity: 0, scale: 1.6, y: -70 }}
            transition={{ duration: 0.7, ease: 'easeOut' }}
            style={{ left: b.x, top: b.y }}
            className="pointer-events-none absolute z-30 -translate-x-1/2 -translate-y-1/2"
          >
            <Heart size={78} className="fill-gold-400 text-gold-400 drop-shadow-[0_4px_16px_rgba(0,0,0,0.45)]" />
          </motion.div>
        ))}
      </AnimatePresence>

      {/* Подсказка про звук: автоплей всегда стартует без звука. */}
      {active && muted && ready && (
        <button
          type="button"
          onClick={onUnmute}
          className="absolute left-3 top-[4.5rem] z-20 flex items-center gap-1.5 rounded-full bg-black/45 px-2.5 py-1 text-[11px] text-cream-50 backdrop-blur-md"
        >
          <Volume2 size={12} /> Включить звук
        </button>
      )}

      {/* Прогресс просмотра — тонкой линией по низу кадра. */}
      <div
        role="progressbar"
        aria-label="Прогресс видео"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progressPercent)}
        onClick={seek}
        className="absolute inset-x-0 bottom-0 z-20 h-4 cursor-pointer px-0 pb-1"
      >
        <div className="h-[3px] w-full bg-white/20">
          <div
            className="h-full bg-cream-50 transition-[width] duration-150 ease-linear"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </div>
    </div>
  );
}
