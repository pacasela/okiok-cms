import { useState } from 'react';
import { Search, MapPin, ChevronDown, SlidersHorizontal } from 'lucide-react';
import { cn } from '@/lib/utils';
import { navigate } from '@/lib/router';
import { RegionDialog } from './RegionDialog';

/**
 * SearchBar — строка поиска шаблона:
 * .search-area → .search-field (иконка, input, регион) + «Найти» + фильтры.
 *
 * Регион выбирается в реальном диалоге /api/geography, а на мобильных
 * строка сжимается и появляется кнопка фильтров — как в шаблоне.
 */
interface SearchBarProps {
  initialQuery?: string;
  initialCity?: string;
  onSearch: (query: string, city: string) => void;
  variant?: 'hero' | 'header' | 'compact';
  className?: string;
  autoFocus?: boolean;
}

export function SearchBar({
  initialQuery = '',
  initialCity = '',
  onSearch,
  className,
  autoFocus,
}: SearchBarProps) {
  const [query, setQuery] = useState(initialQuery);
  const [city, setCity] = useState(initialCity || '');
  const [regionOpen, setRegionOpen] = useState(false);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    onSearch(query.trim(), city);
  }

  function applyCity(next: string) {
    setCity(next);
    try {
      if (next) localStorage.setItem('selected_city', next);
      else localStorage.removeItem('selected_city');
    } catch {
      /* ignore */
    }
  }

  return (
    <>
      <form className={cn('ok-search-area', className)} role="search" onSubmit={submit}>
        <div className="ok-search-field">
          <Search aria-hidden="true" />
          <input
            type="search"
            name="q"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск объявлений"
            aria-label="Поиск объявлений"
            autoComplete="off"
            autoFocus={autoFocus}
          />
          <button
            type="button"
            className="ok-search-region"
            onClick={() => setRegionOpen(true)}
            aria-label={`Регион: ${city || 'все регионы'}`}
          >
            <MapPin />
            <span className="max-w-[130px] truncate">{city || 'Все регионы'}</span>
            <ChevronDown size={15} />
          </button>
        </div>

        <button type="submit" className="btn btn-primary ok-search-submit">
          Найти
        </button>

        <button
          type="button"
          className="ok-icon-btn ok-filter-button"
          aria-label="Фильтры"
          onClick={() =>
            navigate(
              `/search?${new URLSearchParams({
                ...(query.trim() ? { q: query.trim() } : {}),
                ...(city ? { city } : {}),
                filters: '1',
              }).toString()}`
            )
          }
        >
          <SlidersHorizontal />
        </button>
      </form>

      <RegionDialog
        open={regionOpen}
        onClose={() => setRegionOpen(false)}
        value={city}
        onChange={applyCity}
      />
    </>
  );
}
