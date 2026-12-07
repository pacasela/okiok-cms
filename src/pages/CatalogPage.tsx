import { useMemo, useState } from 'react';
import { AppLayout } from '@/components/AppLayout';
import { categoryIcon } from '@/lib/categoryIcons';
import { navigate } from '@/lib/router';
import { useSEO } from '@/lib/seo';
import { cn } from '@/lib/utils';
import type { Category, SiteSettings } from '@/lib/types';
import { ChevronDown, Search as SearchIcon, X } from 'lucide-react';

interface CatalogPageProps {
  settings: SiteSettings | null;
  categories: Category[];
  onSearch: (query: string, city: string) => void;
}

/** Дерево категорий любой глубины (сейчас 3 уровня: раздел → подраздел → марка). */
function CategoryBranch({
  parentId,
  childrenBy,
  go,
  level,
}: {
  parentId: string;
  childrenBy: Map<string, Category[]>;
  go: (slug: string) => void;
  level: number;
}) {
  const kids = childrenBy.get(parentId) ?? [];
  if (!kids.length) return null;
  return (
    <div
      className="ok-panel-chips"
      style={
        level > 0
          ? { margin: '6px 0 0 10px', paddingLeft: 12, borderLeft: '1px solid var(--outline)' }
          : undefined
      }
    >
      {kids.map((kid) => {
        const hasChildren = (childrenBy.get(kid.id) ?? []).length > 0;
        return (
          <div key={kid.id} style={{ width: '100%' }}>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <button type="button" onClick={() => go(kid.slug)} className="ok-chip">
                {kid.name}
              </button>
            </div>
            {hasChildren && (
              <details style={{ margin: '2px 0 8px 4px' }}>
                <summary
                  style={{ cursor: 'pointer', fontSize: 11, color: 'var(--muted)', listStyle: 'none' }}
                >
                  ▸ {(childrenBy.get(kid.id) ?? []).length} марок/типов
                </summary>
                <CategoryBranch
                  parentId={kid.id}
                  childrenBy={childrenBy}
                  go={go}
                  level={level + 1}
                />
              </details>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Полный каталог в оформлении шаблона: все разделы и подразделы на одной
 * странице, с поиском по названию. Нужен там, где модального каталога мало —
 * на телефоне и при поиске раздела по слову.
 */
export function CatalogPage({ settings, categories, onSearch }: CatalogPageProps) {
  useSEO({
    title: `Каталог товаров и услуг — ${settings?.site_name ?? 'Объявления'}`,
    description: 'Все категории и подкатегории: недвижимость, транспорт, электроника, работа, услуги.',
  });

  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string[]>([]);

  const roots = useMemo(() => categories.filter((c) => !c.parent_id && c.is_active), [categories]);
  const childrenBy = useMemo(() => {
    const map = new Map<string, Category[]>();
    for (const c of categories) {
      if (!c.parent_id || !c.is_active) continue;
      if (!map.has(c.parent_id)) map.set(c.parent_id, []);
      map.get(c.parent_id)!.push(c);
    }
    return map;
  }, [categories]);

  const q = query.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!q) return null;
    const out: { root: Category; kids: Category[]; whole: boolean }[] = [];
    const descendants = (id: string): Category[] => {
      const kids = childrenBy.get(id) ?? [];
      const all = [...kids];
      for (const kid of kids) all.push(...descendants(kid.id));
      return all;
    };
    for (const root of roots) {
      const kids = descendants(root.id);
      if (root.name.toLowerCase().includes(q) || root.slug.includes(q)) {
        out.push({ root, kids, whole: true });
        continue;
      }
      const hit = kids.filter((k) => k.name.toLowerCase().includes(q) || k.slug.includes(q));
      if (hit.length) out.push({ root, kids: hit, whole: false });
    }
    return out;
  }, [q, roots, childrenBy]);

  const toggle = (id: string) =>
    setOpen((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const go = (slug: string) => navigate(`/category/${slug}`);

  return (
    <AppLayout settings={settings} categories={categories} onSearch={onSearch}>
      <div className="ok-page-head">
        <p className="ok-eyebrow">Все разделы</p>
        <h1>Каталог</h1>
        <p>
          {roots.length} разделов, {categories.filter((c) => c.parent_id && c.is_active).length} подразделов
        </p>
      </div>

      <div className="ok-search-field" style={{ marginBottom: 22 }}>
        <SearchIcon aria-hidden="true" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Найти раздел: квартиры, смартфоны, ремонт…"
          aria-label="Поиск по разделам"
        />
        {query && (
          <button type="button" onClick={() => setQuery('')} aria-label="Очистить" className="ok-icon-btn">
            <X />
          </button>
        )}
      </div>

      {matches ? (
        <div className="ok-catalog-list">
          {matches.length === 0 && (
            <div className="ok-empty-state">
              <SearchIcon size={42} />
              <h3>Раздел не найден</h3>
              <p>Попробуйте другое слово — например, «квартира» или «ремонт».</p>
            </div>
          )}
          {matches.map(({ root, kids, whole }) => {
            const Icon = categoryIcon(root.icon);
            return (
              <div key={root.id} className="ok-panel">
                <button type="button" onClick={() => go(root.slug)} className="ok-panel-row">
                  <span className="ok-category-icon">
                    <Icon />
                  </span>
                  <strong>{root.name}</strong>
                </button>
                {kids.length > 0 && (
                  <div className="ok-panel-chips">
                    {kids.map((k) => (
                      <button key={k.id} type="button" onClick={() => go(k.slug)} className="ok-chip">
                        {k.name}
                      </button>
                    ))}
                  </div>
                )}
                {!whole && kids.length === 0 && (
                  <p className="ok-muted" style={{ marginTop: 8, fontSize: 12 }}>
                    Совпадений в разделе нет
                  </p>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="ok-catalog-grid">
          {roots.map((root) => {
            const kids = childrenBy.get(root.id) ?? [];
            const Icon = categoryIcon(root.icon);
            const isOpen = open.includes(root.id);
            return (
              <div key={root.id} className="ok-panel">
                <div className="ok-panel-head">
                  <button type="button" onClick={() => go(root.slug)} className="ok-panel-row">
                    <span className="ok-category-icon">
                      <Icon />
                    </span>
                    <span>
                      <strong>{root.name}</strong>
                      <small>{kids.length > 0 ? `${kids.length} подкатегорий` : 'Без подкатегорий'}</small>
                    </span>
                  </button>
                  {kids.length > 0 && (
                    <button
                      type="button"
                      onClick={() => toggle(root.id)}
                      aria-label={isOpen ? 'Свернуть' : 'Развернуть'}
                      aria-expanded={isOpen}
                      className="ok-icon-btn"
                    >
                      <ChevronDown className={cn('transition-transform', isOpen && 'rotate-180')} />
                    </button>
                  )}
                </div>

                {isOpen && kids.length > 0 && (
                  <CategoryBranch
                    parentId={root.id}
                    childrenBy={childrenBy}
                    go={go}
                    level={0}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </AppLayout>
  );
}
