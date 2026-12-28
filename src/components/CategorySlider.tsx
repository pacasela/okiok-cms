import { LayoutGrid } from 'lucide-react';
import { AutoRow } from './AutoRow';
import { categoryIcon } from '@/lib/categoryIcons';
import { navigate } from '@/lib/router';
import type { Category } from '@/lib/types';

interface CategorySliderProps {
  categories: Category[];
  /** Показать плитку «Все категории» в конце ленты. */
  showAll?: boolean;
  allText?: string;
  onSelect?: (category: Category) => void;
}

/**
 * Горизонтальная лента категорий для главной.
 *
 * В отличие от сетки показывает все корневые разделы (их может быть много),
 * листается свайпом на телефоне и перетаскиванием мышью на компьютере
 * (AutoRow). Карточки компактные, с иконкой раздела.
 */
export function CategorySlider({
  categories,
  showAll = false,
  allText = 'Все категории',
  onSelect,
}: CategorySliderProps) {
  return (
    <AutoRow className="ok-category-slider" label="Категории" intervalMs={5200} showIndicators>
      {categories.map((cat) => {
        const Icon = categoryIcon(cat.icon);
        return (
          <button
            key={cat.id}
            type="button"
            className="ok-category-slide"
            onClick={() => (onSelect ? onSelect(cat) : navigate(`/category/${cat.slug}`))}
          >
            <span className="ok-category-slide-icon">
              <Icon />
            </span>
            <span className="ok-category-slide-name">{cat.name}</span>
          </button>
        );
      })}
      {showAll && (
        <button
          type="button"
          className="ok-category-slide ok-category-slide--all"
          onClick={() => navigate('/catalog')}
        >
          <span className="ok-category-slide-icon">
            <LayoutGrid size={21} />
          </span>
          <span className="ok-category-slide-name">{allText}</span>
        </button>
      )}
    </AutoRow>
  );
}
