import type { ReactNode, ButtonHTMLAttributes } from 'react';
import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';

// Исключаем события, которые framer-motion переопределяет своими типами (onDrag и др.),
// чтобы наследующиеся атрибуты кнопки не конфликтовали с HTMLMotionProps.
type NativeButtonProps = Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  | 'onDrag'
  | 'onDragStart'
  | 'onDragEnd'
  | 'onDragOver'
  | 'onDrop'
  | 'onAnimationStart'
  | 'onAnimationEnd'
  | 'onAnimationIteration'
>;

/**
 * CapsuleButton — кнопка-«капсула» с градиентом и шумом.
 * Замена обычных кнопок в витрине.
 *
 * Пропсы:
 * - children — содержимое кнопки
 * - variant — цветовая схема: gold | coral | navy | glass
 * - size — размер: sm | md | lg
 * - onClick, className, disabled, type — стандартные атрибуты кнопки
 */
interface CapsuleButtonProps extends NativeButtonProps {
  children: ReactNode;
  variant?: 'gold' | 'coral' | 'navy' | 'glass';
  size?: 'sm' | 'md' | 'lg';
}

const variantClasses: Record<NonNullable<CapsuleButtonProps['variant']>, string> = {
  // Основная капсула — перекрёстный градиент темы (индиго→изумруд в OkiOk)
  gold: 'bg-gradient-to-r from-gold-500 to-coral-400 text-white shadow-gold-glow',
  // Акцентная капсула — вторичный акцент (изумруд / коралл)
  coral: 'bg-gradient-to-r from-coral-400 to-coral-600 text-white shadow-coral-glow',
  navy: 'bg-gradient-to-r from-navy-700 to-navy-900 text-cream-50 shadow-navy-glow',
  glass: 'glass text-cream-50 hover:border-gold-400/40',
};

const sizeClasses: Record<NonNullable<CapsuleButtonProps['size']>, string> = {
  sm: 'px-4 py-1.5 text-sm',
  md: 'px-6 py-2.5 text-base',
  lg: 'px-8 py-3.5 text-lg',
};

export function CapsuleButton({
  children,
  variant = 'gold',
  size = 'md',
  onClick,
  className,
  disabled,
  type = 'button',
  ...rest
}: CapsuleButtonProps) {
  return (
    <motion.button
      type={type}
      // whileTap — лёгкое сжатие при нажатии для тактильного отклика
      whileTap={{ scale: 0.97 }}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        // базовая капсульная форма
        'relative inline-flex items-center justify-center gap-2 overflow-hidden rounded-full',
        'font-sans font-semibold tracking-wide',
        'transition-all duration-300 focus:outline-none focus:ring-2 focus:ring-gold-400/50',
        variantClasses[variant],
        sizeClasses[size],
        // затемнение и курсор для отключённого состояния
        disabled && 'cursor-not-allowed opacity-50',
        className,
      )}
      {...rest}
    >
      {/* шумовой overlay поверх градиента для текстурного эффекта */}
      <span className="noise pointer-events-none absolute inset-0" aria-hidden />
      {/* содержимое поверх оверлея, всегда в одну линию */}
      <span className="relative z-10 inline-flex items-center justify-center gap-2 whitespace-nowrap">
        {children}
      </span>
    </motion.button>
  );
}
