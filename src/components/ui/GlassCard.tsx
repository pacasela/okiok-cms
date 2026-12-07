import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';

/**
 * GlassCard — переиспользуемая стеклянная карточка-«витрина».
 * Служит базой для карточек объявлений и компаний.
 *
 * Использует токены дизайн-системы:
 * - .card — стеклянный фон (rgba(255,255,255,0.04)) с блюром 8px и скруглением 16px
 * - изумрудное hover-свечение (вторичный акцент)
 *
 * Пропсы:
 * - children — содержимое карточки
 * - className — дополнительные классы
 * - onClick — обработчик клика (если передан, добавляется курсор pointer)
 * - hoverable — включить hover-подъём и изумрудное свечение
 */
interface GlassCardProps {
  children: ReactNode;
  className?: string;
  onClick?: () => void;
  hoverable?: boolean;
}

export function GlassCard({ children, className, onClick, hoverable = true }: GlassCardProps) {
  return (
    <motion.div
      // whileHover — единственный механизм подъёма карточки (без spring, фиксированная длительность)
      whileHover={hoverable ? { y: -4 } : undefined}
      transition={{ duration: 0.2, ease: 'easeOut' }}
      onClick={onClick}
      className={cn(
        // Стеклянный фон, скругление 16px (совпадает с примером)
        'card',
        'rounded-[16px] p-6',
        // Hover-подсветка изумрудом (подъём выполняет framer, без дублирующего CSS-перехода)
        hoverable && 'will-change-transform hover:shadow-[0_8px_40px_-8px_rgba(52,211,153,0.35)]',
        onClick && 'cursor-pointer',
        className,
      )}
    >
      {children}
    </motion.div>
  );
}