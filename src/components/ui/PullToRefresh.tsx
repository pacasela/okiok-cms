import { useCallback, useRef, useState, type ReactNode, type TouchEvent } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { cn } from '@/lib/utils';

/**
 * PullToRefresh — обёртка для обновления ленты жестом «потянуть вниз».
 *
 * Пропсы:
 * - onRefresh — колбэк обновления (может вернуть Promise)
 * - children — содержимое ленты
 * - className — дополнительные классы
 *
 * Логика:
 * - ловит touch-жест вниз, когда страница уже в самом начале скролла
 *   (scrollTop === 0), чтобы не конфликтовать с обычной прокруткой
 * - индикатор-стрелка/спираль увеличивается по мере натяжения
 * - при достижении порога (THRESHOLD) запускается onRefresh
 *   и показывается золотой спиннер
 * - работает на мобильных (touch); на десктопе не мешает
 */
interface PullToRefreshProps {
  onRefresh: () => Promise<void> | void;
  children: ReactNode;
  className?: string;
}

// Порог натяжения (px), после которого срабатывает обновление
const THRESHOLD = 70;
// Максимальный отскок панели (px)
const MAX_PULL = 110;

export function PullToRefresh({ onRefresh, children, className }: PullToRefreshProps) {
  // Текущая величина натяжения (px)
  const [pull, setPull] = useState(0);
  // Идёт ли активное обновление
  const [refreshing, setRefreshing] = useState(false);

  // ref'ы для трекинга жеста без лишних ре-рендеров
  const startYRef = useRef<number>(0);
  const pullingRef = useRef<boolean>(false);
  const refreshPendingRef = useRef<boolean>(false);
  const rafRef = useRef<number | null>(null);

  // Плавное обновление значения pull через requestAnimationFrame
  const setPullSmooth = useCallback((value: number) => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      setPull(value);
      rafRef.current = null;
    });
  }, []);

  const onTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    // Работаем только в самом начале скролла и только одним пальцем
    if (refreshing || e.touches.length !== 1) return;
    if (window.scrollY > 0 || document.documentElement.scrollTop > 0) return;

    startYRef.current = e.touches[0].clientY;
    pullingRef.current = true;
    refreshPendingRef.current = false;
  };

  const onTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    if (!pullingRef.current || refreshing) return;

    const delta = e.touches[0].clientY - startYRef.current;
    // Учитываем только натяжение вниз
    if (delta <= 0) {
      setPullSmooth(0);
      return;
    }

    // Останавливаем нативную прокрутку, пока тянем вниз
    if (window.scrollY === 0) {
      e.preventDefault();
    }

    const next = Math.min(delta, MAX_PULL);
    setPullSmooth(next);
    refreshPendingRef.current = next >= THRESHOLD;
  };

  const onTouchEnd = () => {
    if (!pullingRef.current) return;
    pullingRef.current = false;

    if (refreshPendingRef.current && !refreshing) {
      // Порог достигнут — запускаем обновление с золотым спиннером
      setRefreshing(true);
      setPull(THRESHOLD);
      const result = onRefresh();
      if (result && typeof (result as Promise<void>).then === 'function') {
        (result as Promise<void>).finally(() => {
          setRefreshing(false);
          setPull(0);
        });
      } else {
        setRefreshing(false);
        setPull(0);
      }
    } else {
      // Не дотянули — плавно возвращаем панель
      setPull(0);
    }
  };

  // Показать индикатор только при активном натяжении или обновлении
  const showIndicator = pull > 0 || refreshing;

  return (
    <div
      className={cn('relative overflow-hidden', className)}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
    >
      {/* Индикатор натяжения */}
      <AnimatePresence>
        {showIndicator && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: pull }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2 }}
            className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-end justify-center overflow-hidden"
            style={{ height: pull }}
          >
            <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-full border border-gold-500/30 bg-ink-900/80 backdrop-blur-md">
              {refreshing ? (
                // Золотой спиннер во время обновления
                <span className="block h-5 w-5 animate-spin rounded-full border-2 border-gold-500/30 border-t-gold-500" />
              ) : (
                // Стрелка вниз, вращающаяся в зависимости от натяжения
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="text-gold-400 transition-transform duration-150"
                  style={{ transform: `rotate(${Math.min(pull / THRESHOLD, 1) * 180}deg)` }}
                >
                  <path d="M12 5v14" />
                  <path d="m19 12-7 7-7-7" />
                </svg>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Контент ленты; подпираем на величину pull для эффекта натяжения */}
      <div style={{ transform: `translateY(${pull}px)` }} className="transition-transform duration-100">
        {children}
      </div>
    </div>
  );
}