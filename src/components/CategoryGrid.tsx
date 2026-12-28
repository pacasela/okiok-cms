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
 *
 * Без onSelect плитка — настоящая ссылка <a href>: её видят поисковики
 * и работает «открыть в новой вкладке»; переход внутри SPA перехватывается
 * и выполняется через navigate(). С onSelect (фильтры, мастер) остаётся
 * кнопкой, потому что клик не ведёт на другую страницу.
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
        const className = cn('ok-category-tile', selectedSlug === cat.slug && 'selected');
        const content = (
          <>
            <span className="ok-category-icon">
              <Icon />
            </span>
            <span>{cat.name}</span>
          </>
        );

        if (onSelect) {
          return (
            <button key={cat.id} type="button" onClick={() => onSelect(cat)} className={className}>
              {content}
            </button>
          );
        }

        const href = `/category/${cat.slug}`;
        return (
          <a
            key={cat.id}
            href={href}
            className={className}
            onClick={(e) => {
              // Ctrl/Cmd/Shift/Alt-клик и средняя кнопка: не мешаем браузеру
              // открыть ссылку в новой вкладке/окне.
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
              e.preventDefault();
              navigate(href);
            }}
          >
            {content}
          </a>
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
