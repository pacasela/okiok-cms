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

      <nav
        aria-label="Доска объявлений по регионам"
        style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '6px 12px', fontSize: 12.5 }}
      >
        {[
          ['doska-obyavleniy-dnr', 'ДНР'],
          ['doska-obyavleniy-lnr', 'ЛНР'],
          ['doska-obyavleniy-krym', 'Крым'],
          ['doska-obyavleniy-novye-regiony', 'Новые регионы'],
        ].map(([slug, label]) => {
          const href = `/l/${slug}`;
          return (
            <a
              key={slug}
              href={href}
              style={{ color: 'var(--muted)', textDecoration: 'none' }}
              onClick={(e) => {
                e.preventDefault();
                navigate(href);
              }}
            >
              {label}
            </a>
          );
        })}
      </nav>

      <div>
        <button type="button" className="ok-text-btn" onClick={() => navigate('/contacts')}>
          О проекте
        </button>
      </div>

      <span>© {new Date().getFullYear()} {siteName}</span>
    </footer>
  );
}
