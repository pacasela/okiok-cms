import { Mail, Phone, Building2, FileText, ArrowRight } from 'lucide-react';
import { AppLayout } from '@/components/AppLayout';
import { useSEO } from '@/lib/seo';
import { navigate } from '@/lib/router';
import type { Category, SiteSettings } from '@/lib/types';

interface ContactsPageProps {
  settings: SiteSettings | null;
  categories: Category[];
  onSearch: (query: string, city: string) => void;
}

/**
 * «О проекте» / контакты в оформлении шаблона: реквизиты, телефон и почта
 * из настроек сайта, ссылки на правовые документы.
 */
export function ContactsPage({ settings, categories, onSearch }: ContactsPageProps) {
  useSEO({ title: `Контакты — ${settings?.site_name ?? 'OkiOk'}` });

  const name = settings?.contact_name || 'Организация не указана';
  const inn = settings?.contact_inn || '';
  const email = (settings?.contact_email || '').trim();
  const rawPhone = (settings?.contact_phone || '').trim();
  // Заглушка из старых настроек не должна показываться посетителям (как в приложении).
  const phone = rawPhone.replace(/\D/g, '') === '78000000000' ? '' : rawPhone;
  const phoneClean = phone.replace(/[^+\d]/g, '');

  return (
    <AppLayout settings={settings} categories={categories} onSearch={onSearch}>
      <div className="ok-page-head">
        <p className="ok-eyebrow">О проекте</p>
        <h1>Контакты</h1>
        <p>Свяжитесь с нами любым удобным способом.</p>
      </div>

      <div className="ok-contact-list">
        <div className="ok-panel ok-panel-row">
          <span className="ok-category-icon">
            <Building2 />
          </span>
          <div>
            <p className="ok-muted">Юридическое лицо</p>
            <strong>{name}</strong>
            {inn && (
              <p className="ok-muted" style={{ marginTop: 4, display: 'flex', gap: 6, alignItems: 'center' }}>
                <FileText size={14} /> ИНН: {inn}
              </p>
            )}
          </div>
        </div>

        {phone && (
          <a href={`tel:${phoneClean}`} className="ok-panel ok-panel-row">
            <span className="ok-category-icon">
              <Phone />
            </span>
            <div>
              <p className="ok-muted">Телефон</p>
              <strong>{phone}</strong>
            </div>
            <ArrowRight style={{ marginLeft: 'auto', color: 'var(--primary)' }} />
          </a>
        )}

        {email && (
          <a href={`mailto:${email}`} className="ok-panel ok-panel-row">
            <span className="ok-category-icon">
              <Mail />
            </span>
            <div>
              <p className="ok-muted">Email</p>
              <strong>{email}</strong>
            </div>
            <ArrowRight style={{ marginLeft: 'auto', color: 'var(--primary)' }} />
          </a>
        )}
      </div>

      <div className="ok-panel" style={{ marginTop: 18 }}>
        <p className="ok-muted">
          По вопросам сотрудничества и рекламы пишите на указанный email. Мы отвечаем в течение 24 часов
          в рабочие дни.
        </p>
      </div>

      <div className="ok-form-actions" style={{ justifyContent: 'center', flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-outline" onClick={() => navigate('/offer')}>
          Публичная оферта
        </button>
        <button type="button" className="btn btn-outline" onClick={() => navigate('/privacy')}>
          Политика конфиденциальности
        </button>
        <button type="button" className="btn btn-outline" onClick={() => navigate('/user-agreement')}>
          Пользовательское соглашение
        </button>
      </div>
    </AppLayout>
  );
}
