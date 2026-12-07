import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { ListingCard, ListingCardSkeleton } from '@/components/ListingCard';
import { SKELETON_COUNTS } from '@/constants';
import { cn } from '@/lib/utils';

interface ListingGridProps {
  listings: { id: string }[];
  /** Показывать скелетоны (первичная загрузка). */
  loading?: boolean;
  /** Индикатор подгрузки следующей страницы. */
  loadingMore?: boolean;
  /** Есть ли ещё страницы (включает инфинит-скролл). */
  hasMore?: boolean;
  /** Колбэк подгрузки следующей страницы. */
  onLoadMore?: () => void;
  /** Заглушка вместо пустого состояния (например, скелетоны секций). */
  empty?: ReactNode;
  /** CSS-класс сетки (по умолчанию — сетка шаблона). */
  gridClassName?: string;
  /** Сколько скелетонов показывать при загрузке. */
  skeletonCount?: number;
  /** Внешний ref на sentinel-элемент (для внешнего контроля скролла). */
  sentinelRef?: RefObject<HTMLDivElement>;
}

/**
 * ListingGrid — сетка карточек шаблона: 4 колонки на десктопе, 2 на мобильных.
 * При loading показывает мерцающие скелетоны, при hasMore + onLoadMore
 * подгружает следующую страницу, когда пользователь доскроллит до низа.
 */
export function ListingGrid({
  listings,
  loading = false,
  loadingMore = false,
  hasMore = false,
  onLoadMore,
  empty,
  gridClassName,
  skeletonCount = SKELETON_COUNTS.listings,
  sentinelRef: externalSentinelRef,
}: ListingGridProps) {
  const internalSentinelRef = useRef<HTMLDivElement>(null);
  const sentinelRef = externalSentinelRef ?? internalSentinelRef;

  useEffect(() => {
    if (!onLoadMore || !hasMore) return;
    const el = sentinelRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && !loading && !loadingMore) {
          onLoadMore();
        }
      },
      { rootMargin: '300px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [onLoadMore, hasMore, loading, loadingMore, sentinelRef]);

  if (loading) {
    return (
      <div className={cn('ok-listing-grid', gridClassName)}>
        {Array.from({ length: skeletonCount }).map((_, i) => (
          <ListingCardSkeleton key={i} />
        ))}
      </div>
    );
  }

  if (listings.length === 0) {
    return <>{empty ?? null}</>;
  }

  return (
    <div className="flex flex-col">
      <div className={cn('ok-listing-grid', gridClassName)}>
        {listings.map((l) => (
          <ListingCard key={l.id} listing={l as Parameters<typeof ListingCard>[0]['listing']} />
        ))}
      </div>

      {(hasMore || loadingMore) && (
        <div ref={sentinelRef} className="flex items-center justify-center py-6">
          {loadingMore ? (
            <span className="flex items-center gap-2 text-sm text-[var(--muted)]">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-[var(--outline)] border-t-[var(--primary)]" />
              Загрузка...
            </span>
          ) : (
            <span className="text-xs text-[var(--muted)]">Листайте вниз</span>
          )}
        </div>
      )}
    </div>
  );
}
