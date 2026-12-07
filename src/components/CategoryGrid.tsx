import type { Category } from '@/lib/types';
import { navigate } from '@/lib/router';
import { categoryIcon } from '@/lib/categoryIcons';
import { SKELETON_COUNTS } from '@/constants';
import { cn } from '@/lib/utils';

interface CategoryGridProps {
  categories: Category[];
  /** Ограничить число показываемых категорий (топ-N). */
  limit?: number;
  /** Дополнительный CSS-класс сетки. */
  gridClassName?: string;
  /** Показывать только первые 8 плиток на мобильных (правило шаблона). */
  limitMobile?: boolean;
  /** Выбранная категория (подсветка плитки). */
  selectedSlug?: string;
  /** Внешний обработчик выбора вместо перехода на /category/:slug. */
  onSelect?: (category: Category) => void;
}

/**
 * CategoryGrid — сетка категорий шаблона: 6 колонок на десктопе,
 * 4 на мобильных, круглые иконки в primary-container.
 */
export function CategoryGrid({
  categories,
  limit,
  gridClassName,
  selectedSlug,
  onSelect,
}: CategoryGridProps) {
  const list = limit ? categories.slice(0, limit) : categories;

  return (
    <div className={cn('ok-category-grid', gridClassName)}>
      {list.map((cat) => {
        const Icon = categoryIcon(cat.icon);
        return (
          <button
            key={cat.id}
            type="button"
            onClick={() => (onSelect ? onSelect(cat) : navigate(`/category/${cat.slug}`))}
            className={cn('ok-category-tile', selectedSlug === cat.slug && 'selected')}
          >
            <span className="ok-category-icon">
              <Icon />
            </span>
            <span>{cat.name}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Скелетоны категорий на время загрузки. */
export function CategoryGridSkeleton({ count = SKELETON_COUNTS.categories }: { count?: number }) {
  return (
    <div className="ok-category-grid">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 8,
            minHeight: 98,
            padding: '11px 5px',
          }}
        >
          <div className="skeleton" style={{ width: 43, height: 43, borderRadius: '50%' }} />
          <div className="skeleton" style={{ width: 56, height: 10 }} />
        </div>
      ))}
    </div>
  );
}
