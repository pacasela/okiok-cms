import { useEffect } from 'react';
import { useShops } from '@/hooks/useShops';
import { ShopsViewer } from '@/components/ShopsViewer';
import { useSEO } from '@/lib/seo';
import type { SiteSettings } from '@/lib/types';

interface ShopsPageProps {
  settings: SiteSettings | null;
  startStoryId?: string | null;
  onBack: () => void;
}

/**
 * Полноэкранная лента шопсов.
 *
 * Это отдельная страница, а не модалка: лента занимает весь экран и
 * скроллится снапом, поэтому ей нужен свой роут. Закрытие — системная
 * «назад» или крестик внутри просмотра.
 */
export function ShopsPage({ settings, startStoryId, onBack }: ShopsPageProps) {
  const shops = useShops();

  // Открыть конкретный шопс, если пришли по ссылке /shops?story=<id>
  useEffect(() => {
    if (startStoryId) shops.open(startStoryId);
  }, [startStoryId]); // eslint-disable-line react-hooks/exhaustive-deps

  useSEO({ title: `Шопсы — ${settings?.site_name ?? 'Объявления'}` });

  return (
    <ShopsViewer
      items={shops.items}
      activeTab={shops.tab}
      onTabChange={shops.setTab}
      onUpdate={shops.updateItems}
      startId={shops.openId}
      onBack={onBack}
      loading={shops.loading}
      loadingMore={shops.loadingMore}
      hasMore={shops.hasMore}
      error={shops.error}
      onLoadMore={() => { void shops.loadMore(); }}
      onReload={shops.reload}
      ensureItem={shops.ensureItem}
      city={shops.city}
      setCity={shops.setCity}
      categoryId={shops.categoryId}
      setCategoryId={shops.setCategoryId}
      applyFilters={shops.applyFilters}
      resetFilters={shops.resetFilters}
    />
  );
}
