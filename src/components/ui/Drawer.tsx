import { useEffect, useRef, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useFocusTrap } from '@/lib/useFocusTrap';

/**
 * Drawer — стеклянная выезжающая панель-«витрина» для замены типовых попапов.
 *
 * Пропсы:
 * - open — открыт ли драйер
 * - onClose — колбэк закрытия
 * - title — необязательный заголовок
 * - children — содержимое панели
 * - side — 'bottom' (выезжает снизу, по умолчанию) | 'right' (выезжает справа)
 * - className — дополнительные классы панели
 *
 * Поведение:
 * - затемнённый backdrop (bg-black/50 + backdrop-blur), клик по нему закрывает
 * - блокирует прокрутку body при открытии
 * - клавиша Escape закрывает
 * - верхняя градиентная линия + стеклянный фон .glass bg-ink-900/90
 */
interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  side?: 'bottom' | 'right';
  className?: string;
}

export function Drawer({ open, onClose, title, children, side = 'bottom', className }: DrawerProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();

  // Блокируем прокрутку фона (Escape и Tab обрабатывает focus trap).
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  useFocusTrap(open, panelRef, onClose);

  // Начальное/конечное положение панели в зависимости от стороны выезда
  const isBottom = side === 'bottom';
  const offset = isBottom ? { y: '100%' } : { x: '100%' };

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[1000]">
          {/* Затемнённый фон, клик по нему закрывает драйер */}
          <motion.div
            className="absolute inset-0 bg-black/50 backdrop-blur-sm"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.25 }}
            onClick={onClose}
            aria-hidden="true"
          />

          {/* Стеклянная панель */}
          <motion.div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label={title ?? 'Панель'}
            tabIndex={-1}
            initial={reduceMotion ? false : offset}
            animate={isBottom ? { y: 0 } : { x: 0 }}
            exit={reduceMotion ? undefined : offset}
            transition={{ type: 'tween', duration: reduceMotion ? 0 : 0.35, ease: 'easeInOut' }}
            className={cn(
              'glass bg-ink-900/90 backdrop-blur-2xl shadow-gold-glow fixed flex flex-col',
              // Скругление верхних (bottom) / левых (right) углов
              isBottom
                ? 'inset-x-0 bottom-0 max-h-[88vh] rounded-t-3xl'
                : 'inset-y-0 right-0 max-w-md w-full rounded-l-3xl',
              className
            )}
          >
            {/* Верхняя градиентная линия — акцент «витрины» */}
            <div
              className={cn(
                'gradient-border pointer-events-none absolute',
                isBottom ? 'inset-x-0 top-0 h-px' : 'inset-y-0 left-0 w-px'
              )}
              aria-hidden
            />

            {/* Шапка драйера: заголовок + стеклянная кнопка закрытия */}
            <div className="flex items-center justify-between px-5 py-4">
              {title && (
                <h3 className="font-display text-lg text-cream-50">{title}</h3>
              )}
              <button
                onClick={onClose}
                aria-label="Закрыть"
                className="ml-auto inline-flex h-10 w-10 items-center justify-center rounded-full border border-gold-500/30 bg-white/5 text-cream-100 transition-colors hover:bg-white/10 hover:text-gold-400"
              >
                <X size={18} />
              </button>
            </div>

            {/* Контентная область с прокруткой */}
            <div className="flex-1 overflow-y-auto px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}