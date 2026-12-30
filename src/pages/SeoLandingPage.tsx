import { useEffect, useMemo, useState } from 'react';
import { AppLayout } from '@/components/AppLayout';
import { ListingGrid } from '@/components/ListingGrid';
import { useSEO } from '@/lib/seo';
import { useListings } from '@/hooks/useListings';
import { fetchSeoLandingWithRelated, trackSeoLandingView, type SeoLanding, type SeoLandingRelated } from '@/lib/api';
import { navigate } from '@/lib/router';
import type { SiteSettings, Category } from '@/lib/types';

interface SeoLandingPageProps {
  slug: string;
  settings: SiteSettings | null;
  categories: Category[];
  onSearch: (q: string, city?: string) => void;
}

/**
 * Публичная SEO-посадочная страница (/l/:slug): категория × город × фильтр.
 * Текст и мета приходят из админки, объявления грузятся обычной выдачей.
 */
export function SeoLandingPage({ slug, settings, categories, onSearch }: SeoLandingPageProps) {
  const [landing, setLanding] = useState<SeoLanding | null>(null);
  const [related, setRelated] = useState<SeoLandingRelated[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setRelated([]);
    fetchSeoLandingWithRelated(slug).then((data) => {
      if (cancelled) return;
      setLanding(data?.landing ?? null);
      setRelated(data?.related ?? []);
      setLoading(false);
      if (data?.landing) void trackSeoLandingView(slug);
    });
    return () => {
      cancelled = true;
    };
  }, [slug]);

  useSEO({
    title:
      landing?.title ||
      (landing ? `${landing.h1} | ${settings?.site_name ?? 'Объявления'}` : 'Подборка объявлений'),
    description: landing?.description ?? 'Подборка объявлений по категории, городу и фильтрам.',
  });

  const listOptions = useMemo(() => {
    const isRegion = landing?.filter_key === 'region' && !!landing?.filter_value;
    return {
      categorySlug: landing?.category_slug ?? undefined,
      city: landing?.city || undefined,
      region: isRegion ? landing!.filter_value! : undefined,
      categoryFilters:
        !isRegion && landing?.filter_key && landing?.filter_value
          ? { [landing.filter_key]: landing.filter_value }
          : undefined,
      limit: 20,
    };
  }, [landing]);
  const { listings, total, loading: listLoading, loadingMore, hasMore, loadMore } = useListings(listOptions);

  const paragraphs = (landing?.text_body || '')
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  return (
    <AppLayout
      settings={settings}
      categories={categories}
      onSearch={onSearch}
      initialCity={landing?.city || undefined}
    >
      <div style={{ paddingTop: 18 }}>
        {loading ? (
          <div className="skeleton" style={{ height: 26, width: 260 }} />
        ) : !landing ? (
          <div className="ok-empty-state">
            <h1>Страница не найдена</h1>
            <p>Возможно, подборка была удалена.</p>
            <button type="button" className="btn btn-primary" onClick={() => navigate('/')}>
              На главную
            </button>
          </div>
        ) : (
          <>
            <p className="ok-eyebrow">Подборка</p>
            <h1>{landing.h1}</h1>
            <p className="ok-muted" aria-live="polite">
              {listLoading ? 'Загрузка…' : `${total} объявлений`}
            </p>

            {paragraphs.length > 0 && (
              <div className="ok-seo-text">
                {paragraphs.slice(0, 2).map((p, i) => (
                  <p key={i}>{p}</p>
                ))}
              </div>
            )}

            <ListingGrid
              listings={listings}
              loading={listLoading}
              loadingMore={loadingMore}
              hasMore={hasMore}
              onLoadMore={loadMore}
              empty={
                !listLoading && (
                  <div className="ok-empty-state">
                    <h3>Пока ничего не нашлось</h3>
                    <p>Попробуйте другую подборку или измените фильтры.</p>
                  </div>
                )
              }
            />

            {paragraphs.length > 2 && (
              <div className="ok-seo-text">
                {paragraphs.slice(2).map((p, i) => (
                  <p key={i}>{p}</p>
                ))}
              </div>
            )}

            {related.length > 0 && (
              <nav aria-label="Другие подборки" style={{ marginTop: 24 }}>
                <h2 style={{ fontSize: 18, marginBottom: 10 }}>Смотрите также</h2>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {related.map((r) => {
                    const href = `/l/${encodeURIComponent(r.slug)}`;
                    return (
                      <a
                        key={r.slug}
                        href={href}
                        className="ok-chip"
                        onClick={(e) => {
                          e.preventDefault();
                          navigate(href);
                        }}
                      >
                        {r.h1 || r.slug}
                      </a>
                    );
                  })}
                </div>
              </nav>
            )}
          </>
        )}
      </div>
    </AppLayout>
  );
}
