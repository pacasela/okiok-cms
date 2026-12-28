import { useEffect, useMemo, useState } from 'react';
import { Check, Search as SearchIcon, X } from 'lucide-react';
import { OkModal } from './ui/OkModal';
import { CategoryGrid } from './CategoryGrid';
import { navigate } from '@/lib/router';
import type { Category } from '@/lib/types';

interface CatalogDialogProps {
  open: boolean;
  onClose: () => void;
  categories: Category[];
  /** Подсветить раздел, в котором находится пользователь (активный slug). */
  activeSlug?: string;
}

/**
 * Быстрый выбор раздела из шапки.
 *
 * Раньше здесь были только корневые категории. При большом дереве (сотни
 * разделов) до нужного приходилось идти через несколько страниц, поэтому
 * добавлен поиск по всему дереву с показом пути раздела.
 */
export function CatalogDialog({ open, onClose, categories, activeSlug }: CatalogDialogProps) {
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  const roots = useMemo(
    () => categories.filter((c) => !c.parent_id && c.is_active),
    [categories]
  );
  const byId = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const q = query.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!q) return [];
    const pathFor = (cat: Category): Category[] => {
      const out: Category[] = [];
      const seen = new Set<string>();
      let current: Category | undefined = cat;
      while (current && !seen.has(current.id)) {
        seen.add(current.id);
        out.unshift(current);
        current = current.parent_id ? byId.get(current.parent_id) : undefined;
      }
      return out;
    };
    return categories
      .filter((c) => c.is_active && (c.name.toLowerCase().includes(q) || c.slug.includes(q)))
      .map((c) => ({ category: c, path: pathFor(c) }))
      .sort((a, b) => a.path.length - b.path.length || a.category.name.localeCompare(b.category.name))
      .slice(0, 60);
  }, [q, categories, byId]);

  const openCategory = (cat: Category) => {
    onClose();
    navigate(`/category/${cat.slug}`);
  };

  return (
    <OkModal open={open} onClose={onClose} title="Все категории">
      <p className="ok-modal-copy">Выберите раздел или найдите его по названию.</p>

      <div className="ok-catalog-search">
        <SearchIcon size={16} />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Поиск раздела: Toyota, диван, ремонт…"
          aria-label="Поиск раздела"
        />
        {query && (
          <button type="button" onClick={() => setQuery('')} aria-label="Очистить поиск">
            <X size={14} />
          </button>
        )}
      </div>

      {q ? (
        matches.length > 0 ? (
          <div className="ok-catalog-results">
            {matches.map(({ category, path }) => (
              <button
                key={category.id}
                type="button"
                className="ok-catalog-result"
                onClick={() => openCategory(category)}
              >
                <span className="ok-catalog-result-name">{category.name}</span>
                {path.length > 1 && (
                  <span className="ok-catalog-result-path">
                    {path.slice(0, -1).map((p) => p.name).join(' / ')}
                  </span>
                )}
              </button>
            ))}
          </div>
        ) : (
          <p className="ok-muted" style={{ padding: '18px 4px' }}>
            Ничего не нашлось. Попробуйте другое слово.
          </p>
        )
      ) : roots.length > 0 ? (
        <CategoryGrid
          categories={roots}
          selectedSlug={activeSlug}
          onSelect={openCategory}
        />
      ) : (
        <p className="ok-muted">Категории пока не добавлены.</p>
      )}

      <div className="ok-form-actions">
        <button
          type="button"
          className="btn btn-tonal"
          onClick={() => {
            onClose();
            navigate('/search');
          }}
        >
          <Check size={18} />
          Все объявления
        </button>
      </div>
    </OkModal>
  );
}
