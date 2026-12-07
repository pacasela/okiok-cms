import type { ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';

/**
 * FadeUp — анимированный контейнер появления «затухание + подъём» на framer-motion.
 * Используется для плавного появления блоков при загрузке страницы витрины.
 *
 * Пропсы:
 * - children — содержимое контейнера
 * - delay — задержка начала анимации в секундах (для каскадного появления блоков)
 * - y — начальное вертикальное смещение в пикселях (по умолчанию 20)
 * - className — дополнительные классы для контейнера
 * - as — HTML-тег, в который будет отрендерен контейнер (по умолчанию 'div')
 */
interface FadeUpProps {
  children: ReactNode;
  delay?: number;
  y?: number;
  className?: string;
  as?: 'div' | 'section' | 'article' | 'li' | 'span';
}

// Создаём motion-компоненты для каждого допустимого тега, чтобы поддержать пропс `as`
const MotionTag = {
  div: motion.div,
  section: motion.section,
  article: motion.article,
  li: motion.li,
  span: motion.span,
} as const;

export function FadeUp({ children, delay = 0, y = 20, className, as = 'div' }: FadeUpProps) {
  const reduceMotion = useReducedMotion();

  // При prefers-reduced-motion контент сразу виден на месте.
  if (reduceMotion) {
    const PlainTag = as;
    return <PlainTag className={cn(className)}>{children}</PlainTag>;
  }

  // Выбираем компонент по тегу; если тег не поддерживается — используем div
  const Tag = MotionTag[as] ?? MotionTag.div;

  return (
    <Tag
      // начальное состояние: прозрачный и смещён вниз
      initial={{ opacity: 0, y }}
      // конечное состояние: полностью видимый, на месте
      animate={{ opacity: 1, y: 0 }}
      // плавная кривая замедления с настраиваемой задержкой
      transition={{ duration: 0.6, delay, ease: 'easeOut' }}
      className={cn(className)}
    >
      {children}
    </Tag>
  );
}