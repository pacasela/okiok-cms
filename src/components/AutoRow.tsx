import {
  Children, useEffect, useRef, useState,
  type PointerEvent as ReactPointerEvent, type ReactNode,
} from 'react';
import { cn } from '@/lib/utils';

interface AutoRowProps {
  children: ReactNode;
  className?: string;
  /** Подпись для скринридеров. */
  label?: string;
  /** Интервал автопрокрутки, мс. */
  intervalMs?: number;
  /** Показать индикаторы (точки) под каруселью. */
  showIndicators?: boolean;
}

/**
 * AutoRow — горизонтальный ряд в одну строку с автопрокруткой.
 *
 * Новые элементы «выезжают» слева, старые уходят влево; дойдя до конца,
 * ряд плавно возвращается в начало. Автопрокрутка замирает, пока курсор
 * или фокус внутри ряда (чтобы можно было спокойно нажать карточку),
 * а также при системной настройке «уменьшить движение».
 *
 * На тач-устройствах ряд остаётся обычным свайп-скроллом.
 */
export function AutoRow({
  children,
  className,
  label,
  intervalMs = 4500,
  showIndicators = false,
}: AutoRowProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const pausedRef = useRef(false);
  const [active, setActive] = useState(0);
  const [dots, setDots] = useState(0);
  const [dragging, setDragging] = useState(false);
  const childCount = Children.count(children);

  // Перетаскивание мышью (на тач-устройствах работает обычный свайп).
  const draggingRef = useRef(false);
  const dragStartX = useRef(0);
  const dragStartScroll = useRef(0);
  const movedRef = useRef(false);
  const suppressClick = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const reduceMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const stepSize = () => {
      const first = el.firstElementChild as HTMLElement | null;
      const styles = window.getComputedStyle(el);
      const gap = Number.parseFloat(styles.columnGap || styles.gap || '0') || 12;
      return Math.max(1, (first?.offsetWidth ?? 120) + gap);
    };

    const update = () => {
      const max = Math.max(0, el.scrollWidth - el.clientWidth);
      if (max <= 4) {
        setDots(0);
        setActive(0);
        return;
      }
      const s = stepSize();
      const count = Math.max(1, Math.round(max / s) + 1);
      setDots(count);
      const idx = Math.max(0, Math.min(count - 1, Math.round(el.scrollLeft / s)));
      setActive(idx);
    };

    update();
    el.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);

    if (reduceMotion) {
      return () => {
        el.removeEventListener('scroll', update);
        window.removeEventListener('resize', update);
      };
    }

    const id = window.setInterval(() => {
      if (pausedRef.current || draggingRef.current || document.hidden) return;
      const max = el.scrollWidth - el.clientWidth;
      if (max <= 4) return; // всё помещается — крутить нечего
      const next =
        el.scrollLeft >= max - 4 ? 0 : Math.min(el.scrollLeft + stepSize(), max);
      el.scrollTo({ left: next, behavior: 'smooth' });
    }, intervalMs);

    return () => {
      window.clearInterval(id);
      el.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [intervalMs, childCount]);

  const pause = () => {
    pausedRef.current = true;
  };
  const resume = () => {
    pausedRef.current = false;
  };

  const scrollToIndex = (i: number) => {
    const el = ref.current;
    if (!el) return;
    const first = el.firstElementChild as HTMLElement | null;
    const styles = window.getComputedStyle(el);
    const gap = Number.parseFloat(styles.columnGap || styles.gap || '0') || 12;
    const s = Math.max(1, (first?.offsetWidth ?? 120) + gap);
    const reduceMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ left: i * s, behavior: reduceMotion ? 'auto' : 'smooth' });
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    pause();
    suppressClick.current = false;
    if (e.pointerType === 'touch' || e.button !== 0) return;
    const el = ref.current;
    if (!el) return;
    draggingRef.current = true;
    dragStartX.current = e.clientX;
    dragStartScroll.current = el.scrollLeft;
    movedRef.current = false;
    setDragging(true);
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* старый браузер */
    }
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const el = ref.current;
    if (!el) return;
    const dx = e.clientX - dragStartX.current;
    if (!movedRef.current && Math.abs(dx) > 4) movedRef.current = true;
    if (!movedRef.current) return;
    el.scrollLeft = dragStartScroll.current - dx;
    e.preventDefault();
  };

  const endDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setDragging(false);
    try {
      ref.current?.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    if (movedRef.current) suppressClick.current = true;
    resume();
  };

  return (
    <div className="ok-auto-row-wrap">
      <div
        ref={ref}
        role="group"
        aria-label={label}
        className={cn('ok-row', dragging && 'is-dragging', className)}
        onPointerEnter={pause}
        onPointerLeave={resume}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onClickCapture={(e) => {
          // После протяжки не открываем карточку, по которой случайно «кликнули».
          if (!suppressClick.current) return;
          suppressClick.current = false;
          e.preventDefault();
          e.stopPropagation();
        }}
        onDragStart={(e) => e.preventDefault()}
        onFocusCapture={pause}
        onBlurCapture={resume}
        onTouchStart={pause}
        onTouchEnd={resume}
      >
        {children}
      </div>
      {showIndicators && dots > 1 && (
        <div className="ok-auto-row-dots" role="tablist" aria-label={label ? `${label}: навигация` : 'Навигация по карусели'}>
          {Array.from({ length: dots }).map((_, i) => (
            <button
              key={i}
              type="button"
              role="tab"
              aria-selected={i === active}
              aria-label={`Позиция ${i + 1} из ${dots}`}
              className={cn('ok-auto-row-dot', i === active && 'is-active')}
              onClick={() => scrollToIndex(i)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
