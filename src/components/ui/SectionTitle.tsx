import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * Мелкий заголовок секции: uppercase, разрядка, приглушённый цвет.
 * Используется вместо тяжёлых заголовков внутри карточек.
 */
export function SectionTitle({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <h2
      className={cn(
        'text-xs font-semibold uppercase tracking-[0.16em] text-cream-100/40',
        className
      )}
    >
      {children}
    </h2>
  );
}
