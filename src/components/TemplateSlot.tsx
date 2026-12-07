import { useEffect, useRef, type CSSProperties } from 'react';
import { mountSlot, unmountSlot } from '@/lib/moduleRuntime';

interface TemplateSlotProps {
  /** Имя слота, например `header.after` или `content.before`. */
  name: string;
  className?: string;
  /** Стили контейнера слота. */
  style?: CSSProperties;
}

/**
 * Точка вставки для модулей/шаблонов.
 *
 * Рендерит пустой контейнер с `data-site-slot`, в который moduleRuntime
 * монтирует рендереры зарегистрированных модулей. Если модулей нет —
 * контейнер не занимает места (display: contents).
 */
export function TemplateSlot({ name, className, style }: TemplateSlotProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    mountSlot(name, el);
    return () => unmountSlot(el);
  }, [name]);

  return (
    <div
      ref={ref}
      data-site-slot={name}
      className={className}
      style={{ display: 'contents', ...style }}
    />
  );
}
