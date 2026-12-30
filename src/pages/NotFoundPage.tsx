import { AppLayout } from '@/components/AppLayout';
import { useSEO } from '@/lib/seo';
import { navigate } from '@/lib/router';
import type { Category, SiteSettings } from '@/lib/types';

interface NotFoundPageProps {
  settings: SiteSettings | null;
  categories: Category[];
  /** 404 на поддомене магазина: адрес не подключён или освободился. */
  shopMode?: boolean;
}

/**
 * Явная 404-страница: search-движки не должны индексировать несуществующие
 * адреса, поэтому meta robots выставляется напрямую, а не «по умолчанию».
 */
export function NotFoundPage({ settings, categories, shopMode = false }: NotFoundPageProps) {
  useSEO({
    title: `${shopMode ? 'Магазин не найден' : 'Страница не найдена'} — ${settings?.site_name ?? 'OkiOk'}`,
    description: shopMode
      ? 'Магазин по этому адресу не найден или адрес освободился.'
      : 'Запрошенная страница не существует или была удалена.',
    noindex: true,
  });

  return (
    <AppLayout settings={settings} categories={categories} onSearch={() => navigate('/search')}>
      <div className="flex min-h-[60vh] flex-col items-center justify-center">
        <div className="text-center">
          <div className="mb-4 text-6xl">404</div>
          <h1 className="text-3xl font-bold text-cream-50">
            {shopMode ? 'Магазин не найден' : 'Страница не найдена'}
          </h1>
          <p className="mt-2 text-cream-100/80">
            {shopMode ? 'Такого магазина нет или адрес освободился' : 'Такой страницы нет на витрине'}
          </p>
          {shopMode ? (
            <a href="https://okiok.ru/" className="btn-primary mt-6">На главную OkiOk</a>
          ) : (
            <button onClick={() => navigate('/')} className="btn-primary mt-6">На главную</button>
          )}
        </div>
      </div>
    </AppLayout>
  );
}
