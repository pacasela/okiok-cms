import { useId } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';

export interface SegmentedOption<T extends string> {
  value: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
}

interface SegmentedControlProps<T extends string> {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
  buttonClassName?: string;
  pillClassName?: string;
  ariaLabel?: string;
  /** Число колонок (по умолчанию 2). */
  columns?: number;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  className,
  buttonClassName,
  pillClassName,
  ariaLabel,
  columns,
}: SegmentedControlProps<T>) {
  const id = useId();
  const reduceMotion = useReducedMotion();

  return (
    <div
      className={cn('ok-segmented', columns ? 'three' : undefined, className)}
      style={{
        position: 'relative',
        isolation: 'isolate',
        ...(columns && columns !== 2 ? { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` } : {}),
      }}
      role="tablist"
      aria-label={ariaLabel}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={cn(buttonClassName)}
            style={{
              position: 'relative',
              zIndex: 1,
              background: active ? 'transparent' : undefined,
              borderColor: active ? 'transparent' : undefined,
              color: active ? 'var(--on-container)' : undefined,
            }}
          >
            {active && (
              <motion.span
                layoutId={`seg-pill-${id}`}
                className={pillClassName}
                style={{
                  position: 'absolute',
                  inset: 0,
                  borderRadius: 12,
                  background: 'var(--primary-container)',
                  border: '1px solid var(--primary)',
                  zIndex: -1,
                }}
                transition={reduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 500, damping: 38, mass: 0.7 }}
              />
            )}
            <span style={{ position: 'relative', zIndex: 1, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              {opt.icon}
              {opt.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}
