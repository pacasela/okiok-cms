import { useState, useEffect } from 'react';

interface OptimizedImageProps {
  src?: string | null;
  alt?: string;
  className?: string;
  width?: number;
  height?: number;
  eager?: boolean;
  fallback?: React.ReactNode;
}

/**
 * Обёртка над <img> с:
 *  - автоматическим подключением WebP-версии (если она существует),
 *  - lazy loading (кроме eager),
 *  - отложенной загрузкой до появления в viewport (IntersectionObserver),
 *  - фолбэком на оригинальный формат и на иконку-заглушку.
 */
export default function OptimizedImage({
  src,
  alt = '',
  className,
  width,
  height,
  eager = false,
  fallback,
}: OptimizedImageProps) {
  const [imgSrc, setImgSrc] = useState<string | null>(src ?? null);
  const [inView, setInView] = useState(eager);

  // Наблюдаем за появлением в viewport, чтобы не грузить изображения ниже экрана.
  useEffect(() => {
    if (eager || !src) {
      setInView(true);
      return;
    }
    const el = document.getElementById(`img-${src}`) as HTMLElement | null;
    const target = el || null;
    if (!target || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setInView(true);
            io.disconnect();
          }
        }
      },
      { rootMargin: '200px' }
    );
    io.observe(target);
    return () => io.disconnect();
  }, [src, eager]);

  // Пробуем WebP-версию: если рядом лежит файл .webp, берём его,
  // иначе откатываемся на оригинал.
  useEffect(() => {
    if (!src || !inView) return;
    const webp = tryWebp(src);
    if (webp !== src) {
      // Проверяем доступность WebP-версии, если не смогли — падаем на оригинал.
      const probe = new Image();
      probe.onload = () => setImgSrc(webp);
      probe.onerror = () => setImgSrc(src);
      probe.src = webp;
    } else {
      setImgSrc(src);
    }
  }, [src, inView]);

  if (!inView) {
    return (
      <div id={`img-${src}`} className={className} style={width ? { width } : undefined}>
        {fallback}
      </div>
    );
  }

  return (
    <img
      id={src ? `img-${src}` : undefined}
      src={imgSrc ?? undefined}
      alt={alt}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      width={width}
      height={height}
      className={className}
      style={width ? { width } : undefined}
    />
  );
}

/** Если есть .webp-вариант рядом с оригиналом — вернуть его URL. */
function tryWebp(src: string): string {
  if (/\.(webp|svg|gif)$/i.test(src)) return src;
  const extIndex = src.lastIndexOf('.');
  if (extIndex === -1) return src;
  const base = src.slice(0, extIndex);
  const ext = src.slice(extIndex);
  // Обрабатываем возможные query-параметры.
  const qIndex = ext.indexOf('?');
  const cleanExt = qIndex === -1 ? ext : ext.slice(0, qIndex);
  const query = qIndex === -1 ? '' : ext.slice(qIndex);
  if (!/\.(jpe?g|png)$/i.test(cleanExt)) return src;
  return `${base}.webp${query}`;
}