import { AppLayout } from '@/components/AppLayout';
import { useSEO } from '@/lib/seo';
import { navigate } from '@/lib/router';
import type { Category, SiteSettings } from '@/lib/types';

interface NotFoundPageProps {
  settings: SiteSettings | null;
  categories: Category[];
}

/**
 * Явная 404-страница: search-движки не должны индексировать несуществующие
 * адреса, поэтому meta robots выставляется напрямую, а не «по умолчанию».
 */
export function NotFoundPage({ settings, categories }: NotFoundPageProps) {
  useSEO({
    title: `Страница не найдена — ${settings?.site_name ?? 'OkiOk'}`,
    description: 'Запрошенная страница не существует или была удалена.',
    noindex: true,
  });

  return (
    <AppLayout settings={settings} categories={categories} onSearch={() => navigate('/search')}>
      <div className="flex min-h-[60vh] flex-col items-center justify-center">
        <div className="text-center">
          <div className="mb-4 text-6xl">404</div>
          <h1 className="text-3xl font-bold text-cream-50">Страница не найдена</h1>
          <p className="mt-2 text-cream-100/80">Такой страницы нет на витрине</p>
          <button onClick={() => navigate('/')} className="btn-primary mt-6">На главную</button>
        </div>
      </div>
    </AppLayout>
  );
}
