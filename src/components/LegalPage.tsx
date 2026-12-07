import { useSEO } from '@/lib/seo';
import { navigate } from '@/lib/router';
import { ArrowLeft } from 'lucide-react';

interface LegalPageProps {
  title: string;
  children: React.ReactNode;
}

/**
 * Общая обёртка юридических страниц в оформлении шаблона:
 * заголовок, кнопка «Назад» и колонка документа шириной 760 px.
 */
export function LegalPage({ title, children }: LegalPageProps) {
  useSEO({ title: `${title} | Окик` });
  return (
    <div className="ok-legal">
      <button
        type="button"
        onClick={() => (window.history.length > 1 ? window.history.back() : navigate('/'))}
        className="ok-text-btn"
        style={{ marginBottom: 12 }}
      >
        <ArrowLeft size={16} />
        Назад
      </button>

      <div className="ok-page-head" style={{ marginTop: 0 }}>
        <div style={{ minWidth: 0 }}>
          <p className="ok-eyebrow">Документы</p>
          <h1 style={{ fontSize: 30 }}>{title}</h1>
        </div>
      </div>

      <div className="ok-legal-body">{children}</div>
    </div>
  );
}

/** Shared styled section for legal docs */
export function LegalSection({ num, title, children }: { num: number; title: string; children: React.ReactNode }) {
  return (
    <section className="ok-legal-section">
      <h2>
        <span>{num}</span>
        {title}
      </h2>
      <div className="ok-legal-content">{children}</div>
    </section>
  );
}

export function LegalParagraph({ children }: { children: React.ReactNode }) {
  return <p>{children}</p>;
}
