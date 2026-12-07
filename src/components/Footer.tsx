import { Check } from 'lucide-react';
import { navigate } from '@/lib/router';
import type { SiteSettings, Category } from '@/lib/types';

interface FooterProps {
  settings: SiteSettings | null;
  categories?: Category[];
}

/**
 * Footer — футер шаблона: логотип, подпись, ссылки и копирайт.
 * «О проекте» ведёт на реальную страницу контактов.
 */
export function Footer({ settings }: FooterProps) {
  const siteName = settings?.site_name ?? 'OkiOk';

  return (
    <footer className="ok-footer">
      <button
        type="button"
        className="ok-footer-logo"
        onClick={() => navigate('/')}
        aria-label={`${siteName} — главная`}
      >
        {siteName}
        <span className="ok-brand-check" aria-hidden="true">
          <Check />
        </span>
      </button>

      <p>Хорошим вещам — новые хозяева.</p>

      <div>
        <button type="button" className="ok-text-btn" onClick={() => navigate('/contacts')}>
          О проекте
        </button>
      </div>

      <span>© {new Date().getFullYear()} {siteName}</span>
    </footer>
  );
}
