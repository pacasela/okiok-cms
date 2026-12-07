import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, LayoutGrid, Search as SearchIcon, X } from 'lucide-react';
import { categoryIcon } from '@/lib/categoryIcons';
import { navigate } from '@/lib/router';
import { cn } from '@/lib/utils';
import type { Category } from '@/lib/types';

interface CatalogMenuProps {
  categories: Category[];
  /** Закрыть меню (клик по пункту, Esc, уход фокуса). */
  onClose: () => void;
  /** Открытый слаг категории — подсвечивается в шапке. */
  activeSlug?: string;
}

/**
 * Каталог товаров в шапке: слева корневые категории, справа — разделы
 * выбранной категории и марки/типы внутри раздела. Три уровня:
 *
 *   Авто → Легковые автомобили → Toyota
 *
 * Поиск фильтрует все уровни: ввод «toyota» сразу показывает
 * «Авто → Легковые автомобили → Toyota».
 */
export function CatalogMenu({ categories, onClose, activeSlug }: CatalogMenuProps) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeSubId, setActiveSubId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);

  const roots = useMemo(() => categories.filter((c) => !c.parent_id), [categories]);
  const childrenBy = useMemo(() => {
    const map = new Map<string, Category[]>();
    for (const c of categories) {
      if (!c.parent_id) continue;
      if (!map.has(c.parent_id)) map.set(c.parent_id, []);
      map.get(c.parent_id)!.push(c);
    }
    return map;
  }, [categories]);

  // По умолчанию раскрыта та категория, в которой пользователь уже находится.
  // Ищем слаг на ЛЮБОЙ глубине, чтобы открыть правильную ветку и для марки.
  useEffect(() => {
    if (!activeSlug) return;
    for (const root of roots) {
      if (root.slug === activeSlug) {
        setActiveId(root.id);
        setActiveSubId(childrenBy.get(root.id)?.[0]?.id ?? null);
        return;
      }
      for (const sub of childrenBy.get(root.id) ?? []) {
        if (sub.slug === activeSlug || (childrenBy.get(sub.id) ?? []).some((l) => l.slug === activeSlug)) {
          setActiveId(root.id);
          setActiveSubId(sub.id);
          return;
        }
      }
    }
  }, [activeSlug, roots, childrenBy]);

  // На первом разделе без явного выбора показываем первый.
  useEffect(() => {
    if (!activeId && roots.length) setActiveId(roots[0].id);
  }, [activeId, roots]);

  const q = query.trim().toLowerCase();
  const filteredRoots = useMemo<{ root: Category; kids: Category[] }[]>(() => {
    if (!q) return roots.map((root) => ({ root, kids: childrenBy.get(root.id) ?? [] }));
    const out: { root: Category; kids: Category[] }[] = [];
    for (const root of roots) {
      if (root.name.toLowerCase().includes(q) || root.slug.includes(q)) {
        out.push({ root, kids: childrenBy.get(root.id) ?? [] });
        continue;
      }
      const kids: Category[] = [];
      for (const kid of childrenBy.get(root.id) ?? []) {
        if (kid.name.toLowerCase().includes(q) || kid.slug.includes(q)) {
          kids.push(kid);
          continue;
        }
        const leaves = (childrenBy.get(kid.id) ?? []).filter(
          (leaf) => leaf.name.toLowerCase().includes(q) || leaf.slug.includes(q)
        );
        if (leaves.length) kids.push(kid);
      }
      if (kids.length) out.push({ root, kids });
    }
    return out;
  }, [q, roots, childrenBy]);

  const activeRoot = roots.find((r) => r.id === activeId) ?? null;
  const activeKids = activeRoot ? childrenBy.get(activeRoot.id) ?? [] : [];
  // Активный раздел: явный выбор, иначе первый раздел с марками.
  const activeSub =
    activeKids.find((s) => s.id === activeSubId) ??
    activeKids.find((s) => (childrenBy.get(s.id) ?? []).length > 0) ??
    activeKids[0] ??
    null;
  const thirdLevel = activeSub ? childrenBy.get(activeSub.id) ?? [] : [];
  const ActiveIcon = activeRoot ? categoryIcon(activeRoot.icon) : LayoutGrid;

  const go = (slug: string) => {
    navigate(`/category/${slug}`);
    onClose();
  };

  const matchesLeaves = (kid: Category) =>
    (childrenBy.get(kid.id) ?? []).filter(
      (leaf) => leaf.name.toLowerCase().includes(q) || leaf.slug.includes(q)
    );

  return (
    <div className="w-[min(92vw,760px)]">
      <div className="flex items-center gap-2 border-b border-[var(--color-border)] px-3 pb-2.5">
        <SearchIcon size={16} className="shrink-0 text-[var(--color-text-secondary)]" />
        <input
          ref={searchRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Поиск по разделам: квартиры, Toyota, смартфоны…"
          className="min-w-0 flex-1 bg-transparent py-1 text-sm text-[var(--color-text)] outline-none placeholder:text-[var(--color-text-secondary)]/70"
        />
        {query && (
          <button
            onClick={() => setQuery('')}
            aria-label="Очистить"
            className="shrink-0 text-[var(--color-text-secondary)] transition-colors hover:text-[var(--color-text)]"
          >
            <X size={14} />
          </button>
        )}
      </div>

      <div className="grid grid-cols-[210px_1fr] gap-0">
        {/* Разделы */}
        <div className="max-h-[420px] overflow-y-auto border-r border-[var(--color-border)] py-2 pr-1">
          {filteredRoots.length === 0 && (
            <p className="px-3 py-6 text-center text-xs text-[var(--color-text-secondary)]">
              Ничего не нашлось
            </p>
          )}
          {filteredRoots.map(({ root }) => {
            const Icon = categoryIcon(root.icon);
            const isActive = !q && root.id === activeId;
            return (
              <button
                key={root.id}
                onMouseEnter={() => {
                  if (!q) {
                    setActiveId(root.id);
                    setActiveSubId(null);
                  }
                }}
                onClick={() => go(root.slug)}
                className={cn(
                  'flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left transition-colors',
                  isActive
                    ? 'bg-[var(--color-blue-light)] text-[var(--color-primary)]'
                    : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]'
                )}
              >
                <span
                  className={cn(
                    'flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px]',
                    isActive
                      ? 'bg-[var(--color-surface)] text-[var(--color-primary)]'
                      : 'bg-[var(--color-surface-secondary)] text-[var(--color-icon)]'
                  )}
                >
                  <Icon size={16} />
                </span>
                <span className="min-w-0 flex-1 truncate text-sm">{root.name}</span>
                <ChevronRight
                  size={14}
                  className={cn(
                    'shrink-0 text-[var(--color-text-secondary)] transition-opacity',
                    isActive ? 'opacity-100' : 'opacity-0'
                  )}
                />
              </button>
            );
          })}
        </div>

        {/* Разделы и марки выбранной категории */}
        <div className="max-h-[420px] overflow-y-auto px-3 py-2.5">
          {!q && activeRoot && (
            <>
              <button
                onClick={() => go(activeRoot.slug)}
                className="mb-2.5 flex w-full items-center gap-2.5 rounded-[10px] bg-[var(--color-surface-secondary)] px-3 py-2.5 text-left transition-colors hover:bg-[var(--color-surface-hover)]"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[var(--color-blue-light)] text-[var(--color-primary)]">
                  <ActiveIcon size={18} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-[var(--color-text)]">{activeRoot.name}</span>
                  <span className="block text-xs text-[var(--color-text-secondary)]">Все объявления раздела</span>
                </span>
              </button>

              {activeKids.length > 0 ? (
                <div className="flex gap-1">
                  {/* Второй уровень */}
                  <div className="w-[185px] shrink-0 border-r border-[var(--color-border)] pr-1">
                    {activeKids.map((sub) => {
                      const hasLeaves = (childrenBy.get(sub.id) ?? []).length > 0;
                      const isActive = sub.id === activeSub?.id;
                      return (
                        <button
                          key={sub.id}
                          onMouseEnter={() => setActiveSubId(sub.id)}
                          onClick={() => go(sub.slug)}
                          className={cn(
                            'flex w-full items-center gap-1.5 truncate rounded-[8px] px-2.5 py-2 text-left text-sm transition-colors',
                            isActive
                              ? 'bg-[var(--color-blue-light)] text-[var(--color-primary)]'
                              : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]'
                          )}
                        >
                          <span className="min-w-0 flex-1 truncate">{sub.name}</span>
                          {hasLeaves && <ChevronRight size={13} className="shrink-0 opacity-60" />}
                        </button>
                      );
                    })}
                  </div>

                  {/* Третий уровень: марки/типы выбранного раздела */}
                  {activeSub && thirdLevel.length > 0 && (
                    <div className="min-w-0 flex-1 pl-1">
                      <button
                        onClick={() => go(activeSub.slug)}
                        className="mb-1 block w-full truncate rounded-[8px] px-2.5 py-1.5 text-left text-xs font-medium text-[var(--color-primary)] transition-colors hover:bg-[var(--color-surface-hover)]"
                      >
                        {activeSub.name} — все
                      </button>
                      <div className="grid grid-cols-2 gap-0.5">
                        {thirdLevel.map((leaf) => (
                          <button
                            key={leaf.id}
                            onClick={() => go(leaf.slug)}
                            className="block truncate rounded-[8px] px-2.5 py-1.5 text-left text-sm text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]"
                          >
                            {leaf.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <p className="px-2 py-4 text-xs text-[var(--color-text-secondary)]">
                  В разделе пока нет подкатегорий
                </p>
              )}
            </>
          )}

          {q && (
            <div>
              <p className="mb-2 px-2 text-xs text-[var(--color-text-secondary)]">
                {filteredRoots.reduce((n, r) => n + r.kids.length, 0)} разделов найдено
              </p>
              {filteredRoots.map(({ root, kids }) => (
                <div key={root.id} className="mb-2">
                  <button
                    onClick={() => go(root.slug)}
                    className="mb-0.5 block w-full truncate rounded-[8px] bg-[var(--color-surface-secondary)] px-2.5 py-1.5 text-left text-sm font-medium text-[var(--color-text)] transition-colors hover:bg-[var(--color-surface-hover)]"
                  >
                    {root.name}
                  </button>
                  {kids.length > 0 && (
                    <div className="pl-2">
                      {kids.map((kid) => {
                        const leaves =
                          kid.name.toLowerCase().includes(q) || kid.slug.includes(q)
                            ? childrenBy.get(kid.id) ?? []
                            : matchesLeaves(kid);
                        return (
                          <div key={kid.id} className="mb-0.5">
                            <button
                              onClick={() => go(kid.slug)}
                              className="block w-full truncate rounded-[8px] px-2.5 py-1.5 text-left text-sm text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]"
                            >
                              {kid.name}
                            </button>
                            {leaves.length > 0 && (
                              <div className="pl-3">
                                {leaves.map((leaf) => (
                                  <button
                                    key={leaf.id}
                                    onClick={() => go(leaf.slug)}
                                    className="block w-full truncate rounded-[8px] px-2.5 py-1 text-left text-xs text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]"
                                  >
                                    — {leaf.name}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <button
        onClick={() => {
          navigate('/catalog');
          onClose();
        }}
        className="mt-0.5 flex w-full items-center justify-center gap-1 border-t border-[var(--color-border)] py-2.5 text-sm font-medium text-[var(--color-primary)] transition-colors hover:bg-[var(--color-surface-hover)]"
      >
        Весь каталог <ChevronRight size={15} />
      </button>
    </div>
  );
}
