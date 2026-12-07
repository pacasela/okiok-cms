/* eslint-disable react-refresh/only-export-components -- rule only affects dev Fast Refresh; splitting exports is a separate refactor */
import type { ReactNode } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { OkModal } from './ui/OkModal';
import { useGeography } from '@/lib/useGeography';
import type { Category } from '@/lib/types';
import type { FilterValues } from './CategoryFilterFields';

/** Фильтры выдачи. Те же поля, что были в сайдбаре, но в диалоге шаблона. */
export interface SearchFilters {
  priceMin: string;
  priceMax: string;
  condition: string;
  city: string;
  companyId: string;
  companyOnly: boolean;
  /** Тип продавца: '' — все, 'private' — частные, 'company' — компании. */
  sellerType: '' | 'private' | 'company';
  /** Только компании с верификацией администрации. */
  verifiedOnly: boolean;
  /** Параметры категории (комнаты, площадь, марка…); ключ — key фильтра. */
  cat: FilterValues;
}

export const EMPTY_FILTERS: SearchFilters = {
  priceMin: '',
  priceMax: '',
  condition: '',
  city: '',
  companyId: '',
  companyOnly: false,
  sellerType: '',
  verifiedOnly: false,
  cat: {},
};

interface FiltersDialogProps {
  open: boolean;
  onClose: () => void;
  categories: Category[];
  /** Текущий раздел (для селекта категории). */
  categorySlug?: string;
  onCategoryChange: (slug: string) => void;
  /** Редактируемые значения (черновик). */
  value: SearchFilters;
  onChange: (patch: Partial<SearchFilters>) => void;
  onApply: () => void;
  onReset: () => void;
  /** Дополнительные поля: параметры категории и продавец. */
  children?: ReactNode;
}

/**
 * «Фильтры» — сценарий шаблона: категория, регион, цена, состояние,
 * продавец и параметры раздела в одном диалоге. Регионы и города — из
 * реального /api/geography, категории — из API.
 */
export function FiltersDialog({
  open,
  onClose,
  categories,
  categorySlug,
  onCategoryChange,
  value,
  onChange,
  onApply,
  onReset,
  children,
}: FiltersDialogProps) {
  const { regions } = useGeography();

  const roots = categories.filter((c) => !c.parent_id && c.is_active);
  const childrenBy = new Map<string, Category[]>();
  for (const c of categories) {
    if (!c.parent_id || !c.is_active) continue;
    if (!childrenBy.has(c.parent_id)) childrenBy.set(c.parent_id, []);
    childrenBy.get(c.parent_id)!.push(c);
  }

  return (
    <OkModal open={open} onClose={onClose} title="Фильтры">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onApply();
        }}
      >
        <p className="ok-modal-copy">Уточните, что и где искать.</p>

        <label className="ok-field">
          Категория
          <select
            name="category"
            value={categorySlug ?? ''}
            onChange={(e) => onCategoryChange(e.target.value)}
          >
            <option value="">Все категории</option>
            {roots.map((root) => (
              <optgroup key={root.id} label={root.name}>
                <option value={root.slug}>Все в разделе</option>
                {(childrenBy.get(root.id) ?? []).map((child) => (
                  <option key={child.id} value={child.slug}>
                    {child.name}
                  </option>
                ))}
                {(childrenBy.get(root.id) ?? []).flatMap((child) =>
                  (childrenBy.get(child.id) ?? []).map((leaf) => (
                    <option key={leaf.id} value={leaf.slug}>
                      — {child.name}: {leaf.name}
                    </option>
                  ))
                )}
              </optgroup>
            ))}
          </select>
        </label>

        <label className="ok-field">
          Регион
          <select
            name="region"
            value={value.city}
            onChange={(e) => onChange({ city: e.target.value })}
          >
            <option value="">Вся страна</option>
            {regions.map((region) => (
              <optgroup key={region.id} label={region.name}>
                {(region.cities ?? []).map((city) => (
                  <option key={city.id} value={city.name}>
                    {city.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>

        <div className="ok-form-row">
          <label className="ok-field">
            Цена от, ₽
            <input
              type="number"
              name="min"
              min={0}
              step={1}
              placeholder="0"
              value={value.priceMin}
              onChange={(e) => onChange({ priceMin: e.target.value })}
            />
          </label>
          <label className="ok-field">
            Цена до, ₽
            <input
              type="number"
              name="max"
              min={0}
              step={1}
              placeholder="Без ограничений"
              value={value.priceMax}
              onChange={(e) => onChange({ priceMax: e.target.value })}
            />
          </label>
        </div>

        <label className="ok-field">
          Состояние
          <select
            name="condition"
            value={value.condition}
            onChange={(e) => onChange({ condition: e.target.value })}
          >
            <option value="">Любое</option>
            <option value="new">Новое</option>
            <option value="used">Б/у</option>
          </select>
        </label>

        <label className="ok-check-field">
          <input
            type="checkbox"
            name="company"
            checked={value.companyOnly}
            onChange={(e) =>
              onChange({
                companyOnly: e.target.checked,
                companyId: e.target.checked ? '' : value.companyId,
              })
            }
          />
          Только от компаний
        </label>

        {children && <div style={{ marginTop: 17 }}>{children}</div>}

        <div className="ok-form-actions">
          <button type="button" className="btn btn-tonal" onClick={onReset}>
            Сбросить
          </button>
          <button type="submit" className="btn btn-primary">
            <SlidersHorizontal size={18} />
            Показать объявления
          </button>
        </div>
      </form>
    </OkModal>
  );
}
