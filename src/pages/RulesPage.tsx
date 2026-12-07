import { AppLayout } from '@/components/AppLayout';
import { Breadcrumbs } from '@/components/Breadcrumbs';
import { useSEO } from '@/lib/seo';
import type { SiteSettings, Category } from '@/lib/types';
import { Shield } from 'lucide-react';

interface RulesPageProps {
  settings: SiteSettings | null;
  categories: Category[];
  onSearch: (q: string, c: string) => void;
}

/**
 * Правила публикации в оформлении шаблона: заголовок, документ и список
 * базовых требований. Текст правил берётся из настроек сайта.
 */
export function RulesPage({ settings, categories, onSearch }: RulesPageProps) {
  useSEO({ title: `Правила публикации — ${settings?.site_name ?? 'Объявления'}` });

  return (
    <AppLayout settings={settings} categories={categories} onSearch={onSearch}>
      <div className="ok-legal">
        <Breadcrumbs items={[{ label: 'Правила публикации' }]} />

        <div className="ok-page-head" style={{ marginTop: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 13, minWidth: 0 }}>
            <span
              style={{
                width: 46,
                height: 46,
                flexShrink: 0,
                display: 'grid',
                placeItems: 'center',
                borderRadius: 14,
                background: 'var(--primary-container)',
                color: 'var(--on-container)',
              }}
            >
              <Shield size={22} />
            </span>
            <div style={{ minWidth: 0 }}>
              <p className="ok-eyebrow">Документы</p>
              <h1 style={{ fontSize: 28 }}>Правила публикации</h1>
            </div>
          </div>
        </div>

        <div className="ok-legal-body">
          <p style={{ whiteSpace: 'pre-wrap' }}>
            {settings?.rules ?? 'Соблюдайте правила площадки.'}
          </p>

          <section className="ok-legal-section">
            <h2>
              <span>1</span>
              Основные правила
            </h2>
            <div className="ok-legal-content">
              <ul>
                <li>Запрещены объявления, нарушающие законодательство РФ</li>
                <li>Запрещены оскорбления, спам и обман покупателей</li>
                <li>Объявление должно содержать достоверную информацию</li>
                <li>Фотографии должны соответствовать товару</li>
                <li>Запрещено дублирование объявлений</li>
                <li>Цена должна быть реальной</li>
              </ul>
            </div>
          </section>

          <section className="ok-legal-section">
            <h2>
              <span>2</span>
              Модерация
            </h2>
            <div className="ok-legal-content">
              <p>
                Все объявления проходят модерацию. Время проверки — обычно до 1 часа.
                Объявления, нарушающие правила, блокируются без возможности восстановления.
              </p>
            </div>
          </section>
        </div>
      </div>
    </AppLayout>
  );
}
