/* eslint-disable react-refresh/only-export-components -- rule only affects dev Fast Refresh; splitting exports is a separate refactor */
import { useState } from 'react';
import type { CategoryFilter } from '@/lib/types';
import { cn } from '@/lib/utils';
import { fromUrlFilters, toUrlFilters } from '@/features/classification/serialize';
import type { AttributeValues } from '@/features/classification/types';

/**
 * Значения фильтров — тот же канонический тип, что используют мастер и реестр
 * характеристик. Старый UI продолжает работать без изменений, но сериализация
 * URL теперь одна для всех разделов.
 */
export type FilterValues = AttributeValues;

interface CategoryFilterFieldsProps {
  filters: CategoryFilter[];
  values: FilterValues;
  onChange: (key: string, value: FilterValues[string]) => void;
  /**
   * Режим панели подбора: компактная сетка вместо длинных селектов,
   * варианты-чипы и свёрнутые группы. В форме объявления — обычная
   * раскладка по одному полю в ряд, там важна читаемость подписей.
   */
  compact?: boolean;
  className?: string;
}

/** Сколько вариантов показывать до кнопки «ещё N». */
const CHIPS_LIMIT = 6;

export function CategoryFilterFields({
  filters,
  values,
  onChange,
  compact,
  className,
}: CategoryFilterFieldsProps) {
  if (filters.length === 0) return null;
  if (!compact) return <FullLayout filters={filters} values={values} onChange={onChange} className={className} />;
  return <CompactLayout filters={filters} values={values} onChange={onChange} className={className} />;
}

const field = 'ok-filter-input';

/* ======================= Панель подбора (компактно) ======================= */

function CompactLayout({
  filters,
  values,
  onChange,
  className,
}: Omit<CategoryFilterFieldsProps, 'compact'>) {
  // Длинные перечисления (тип дома, марка…) прячем: в панели важна скорость,
  // а не полнота. Показать остальное — один клик.
  const [expanded, setExpanded] = useState<string[]>([]);

  const visible = (f: CategoryFilter) => {
    if (f.type !== 'multiselect' && f.type !== 'select') return true;
    if (f.options.length <= CHIPS_LIMIT) return true;
    return expanded.includes(f.key);
  };

  return (
    <div className={cn('ok-filter-grid', className)}>
      {filters.map((f) => (
        <Field
          key={f.id}
          f={f}
          value={values[f.key]}
          onChange={(v) => onChange(f.key, v)}
          compact
          spanFull={f.type === 'range' || f.type === 'multiselect' || f.type === 'text'}
          expanded={visible(f)}
          onToggle={() =>
            setExpanded((prev) =>
              prev.includes(f.key) ? prev.filter((k) => k !== f.key) : [...prev, f.key]
            )
          }
        />
      ))}
    </div>
  );
}

/* ========================== Форма объявления ============================ */

function FullLayout({
  filters,
  values,
  onChange,
  className,
}: Omit<CategoryFilterFieldsProps, 'compact'>) {
  return (
    <div className={cn('ok-filter-grid full', className)}>
      {filters.map((f) => (
        <Field
          key={f.id}
          f={f}
          value={values[f.key]}
          onChange={(v) => onChange(f.key, v)}
          spanFull={f.type === 'multiselect'}
        />
      ))}
    </div>
  );
}

/* ============================== Поле ==================================== */

interface FieldProps {
  f: CategoryFilter;
  value: FilterValues[string] | undefined;
  onChange: (v: FilterValues[string]) => void;
  compact?: boolean;
  spanFull?: boolean;
  expanded?: boolean;
  onToggle?: () => void;
}

function Field({ f, value, onChange, compact, spanFull, expanded, onToggle }: FieldProps) {
  const col = spanFull ? 'col-span-2' : 'col-span-1';

  // --- Чекбокс: одна строка, без подписи-метки ---
  if (f.type === 'checkbox') {
    const checked = value === true || value === 'true';
    return (
      <label
        className={cn(
          'ok-check-field',
          compact ? col : 'sm:col-span-1'
        )}
      >
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className="truncate">{f.label}</span>
      </label>
    );
  }

  // --- Диапазон: подпись и два поля в одну строку ---
  if (f.type === 'range') {
    const cur = (typeof value === 'object' && value !== null && !Array.isArray(value)
      ? value
      : {}) as { min?: string; max?: string };
    return (
      <div className={col}>
        <Label f={f} compact={compact} />
        <div className="flex items-center gap-1.5">
          <input
            type="number"
            inputMode="numeric"
            value={cur.min ?? ''}
            min={f.min_value ?? undefined}
            max={f.max_value ?? undefined}
            onChange={(e) => onChange({ ...cur, min: e.target.value })}
            placeholder={f.min_value != null ? String(f.min_value) : 'от'}
            aria-label={`${f.label} от`}
            className={field}
          />
          <span className="ok-muted" style={{ fontSize: 12 }}>—</span>
          <input
            type="number"
            inputMode="numeric"
            value={cur.max ?? ''}
            min={f.min_value ?? undefined}
            max={f.max_value ?? undefined}
            onChange={(e) => onChange({ ...cur, max: e.target.value })}
            placeholder={f.max_value != null ? String(f.max_value) : 'до'}
            aria-label={`${f.label} до`}
            className={field}
          />
          {f.unit && <span className="ok-muted" style={{ fontSize: 12, flexShrink: 0 }}>{f.unit}</span>}
        </div>
      </div>
    );
  }

  // --- Мультивыбор: чипы ---
  if (f.type === 'multiselect') {
    const selected = Array.isArray(value) ? value : [];
    const shown = expanded ? f.options : f.options.slice(0, CHIPS_LIMIT);
    const hidden = f.options.length - shown.length;
    return (
      <div className={col}>
        <Label f={f} compact={compact} />
        <div className="flex flex-wrap gap-1">
          {shown.map((o) => (
            <Chip
              key={o.value}
              active={selected.includes(String(o.value))}
              onClick={() =>
                onChange(
                  selected.includes(String(o.value))
                    ? selected.filter((v) => v !== String(o.value))
                    : [...selected, String(o.value)]
                )
              }
            >
              {o.label}
            </Chip>
          ))}
          {hidden > 0 && (
            <button type="button" onClick={onToggle} className="ok-chip more">
              ещё {hidden}
            </button>
          )}
          {hidden <= 0 && expanded && f.options.length > CHIPS_LIMIT && onToggle && (
            <button type="button" onClick={onToggle} className="ok-chip more">
              свернуть
            </button>
          )}
        </div>
      </div>
    );
  }

  // --- Одиночный выбор: чипы, если вариантов мало, иначе список ---
  if (f.type === 'select') {
    const current = typeof value === 'string' ? value : '';
    if (f.options.length <= CHIPS_LIMIT) {
      return (
        <div className={col}>
          <Label f={f} compact={compact} />
          <div className="flex flex-wrap gap-1">
            {f.options.map((o) => (
              <Chip key={o.value} active={current === String(o.value)} onClick={() => onChange(String(o.value))}>
                {o.label}
              </Chip>
            ))}
          </div>
        </div>
      );
    }
    const shown = expanded ? f.options : f.options.slice(0, CHIPS_LIMIT);
    const hidden = f.options.length - shown.length;
    return (
      <div className={col}>
        <Label f={f} compact={compact} />
        <div className="flex flex-wrap gap-1">
          {shown.map((o) => (
            <Chip key={o.value} active={current === String(o.value)} onClick={() => onChange(String(o.value))}>
              {o.label}
            </Chip>
          ))}
          <button type="button" onClick={onToggle} className="ok-chip more">
            {hidden > 0 ? `ещё ${hidden}` : 'свернуть'}
          </button>
        </div>
      </div>
    );
  }

  // --- Текст и число ---
  const isNumber = f.type === 'number';
  return (
    <div className={col}>
      <Label f={f} compact={compact} />
      <div className="flex items-center gap-1.5">
        <input
          type={isNumber ? 'number' : 'text'}
          inputMode={isNumber ? 'numeric' : 'search'}
          value={typeof value === 'string' ? value : ''}
          min={isNumber ? f.min_value ?? undefined : undefined}
          max={isNumber ? f.max_value ?? undefined : undefined}
          onChange={(e) => onChange(e.target.value)}
          placeholder={f.placeholder ?? (isNumber ? '0' : 'Не важно')}
          className={field}
        />
        {f.unit && <span className="ok-muted" style={{ fontSize: 12, flexShrink: 0 }}>{f.unit}</span>}
      </div>
    </div>
  );
}

function Label({ f, compact }: { f: CategoryFilter; compact?: boolean }) {
  return (
    <span className={cn('ok-filter-label', compact && 'compact')}>
      {f.label}
      {f.is_required && <span style={{ marginLeft: 2, color: 'var(--error)' }}>*</span>}
    </span>
  );
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn('ok-chip', active && 'selected')}
    >
      {children}
    </button>
  );
}

/**
 * Превращает значения полей в query-параметры подбора:
 * range -> key_min/key_max, checkbox -> key=true, multiselect -> key=a&key=b.
 * Реальная реализация живёт в общей сериализации классификации.
 */
export function filterValuesToParams(values: FilterValues): URLSearchParams {
  return toUrlFilters(values);
}

/** Обратное преобразование: query-параметры -> значения полей. */
export function paramsToFilterValues(sp: URLSearchParams): FilterValues {
  return fromUrlFilters(sp);
}
