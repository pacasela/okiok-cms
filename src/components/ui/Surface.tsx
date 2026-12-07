import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * Единственный тип «контейнера» на страницах: тонкая граница и едва заметный
 * фон. Заменяет .card там, где нужен один аккуратный блок (форма, панель
 * действий, фильтры), а не «карточка на каждый раздел».
 */
export function Surface({
  children,
  className,
  as: Tag = 'div',
}: {
  children: ReactNode;
  className?: string;
  as?: 'div' | 'section' | 'aside' | 'form';
}) {
  return (
    <Tag className={cn('rounded-2xl border border-white/[0.07] bg-white/[0.025]', className)}>
      {children}
    </Tag>
  );
}
