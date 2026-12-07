import { ArrowRight, Star, Store, BadgeCheck, Users, Package, Megaphone } from 'lucide-react';
import type { Company } from '@/lib/types';
import { navigate } from '@/lib/router';
import { cn } from '@/lib/utils';
import { VerifiedIcon } from '@/components/VerifiedIcon';

interface CompanyCardProps {
  company: Company;
  compact?: boolean;
}

/**
 * Карточка магазина в каталоге: обложка-витрина, логотип, бейджи,
 * метрики и явный переход «Открыть магазин».
 */
export function CompanyCard({ company, compact = false }: CompanyCardProps) {
  const rating = Number(company.rating ?? 0);
  const reviews = Number(company.reviews_count ?? 0);
  const products = Number(company.listing_count ?? 0);

  return (
    <button
      type="button"
      className={cn('ok-company-card', 'ok-store-card')}
      onClick={() => navigate(`/company/${company.slug}`)}
      aria-label={`Открыть магазин ${company.name}`}
    >
      <div className="ok-company-card-cover">
        {company.cover_image ? (
          <img src={company.cover_image} alt="" loading="lazy" />
        ) : (
          <span className="ok-store-card-pattern"><Store size={34} /></span>
        )}
        <span className="ok-store-card-badges">
          {company.is_vip_magazine && (
            <span className="ok-store-badge vip"><Star size={11} fill="currentColor" /> VIP</span>
          )}
          {company.is_recommended && !company.is_vip_magazine && (
            <span className="ok-store-badge recommend"><BadgeCheck size={11} /> Рекомендуем</span>
          )}
          {company.is_promoted && (
            <span className="ok-store-badge promo"><Megaphone size={11} /> Реклама</span>
          )}
        </span>
      </div>

      <div className="ok-company-card-body">
        <span className="ok-company-card-logo">
          {company.logo ? (
            <img src={company.logo} alt="" loading="lazy" />
          ) : (
            (company.name?.[0] ?? '?').toUpperCase()
          )}
        </span>
        <div className="ok-company-card-info">
          <h3>{company.name}<VerifiedIcon company={company} /></h3>
          <div className="ok-company-card-meta">
            <span className="ok-store-rating">
              <Star size={12} fill="currentColor" /> {rating.toFixed(1)}
              {reviews > 0 && <small>({reviews})</small>}
            </span>
            {products > 0 && (
              <span><Package size={11} /> {products}</span>
            )}
            {!compact && (company.subscriber_count ?? 0) > 0 && (
              <span><Users size={11} /> {company.subscriber_count}</span>
            )}
          </div>
        </div>
      </div>

      {!compact && company.description && (
        <p className="ok-company-card-desc">{company.description}</p>
      )}

      <span className="ok-store-card-cta">
        Открыть магазин <ArrowRight size={14} />
      </span>
    </button>
  );
}

export function CompanyCardSkeleton() {
  return (
    <div className="ok-company-card" aria-hidden="true">
      <div className="ok-company-card-cover skeleton" />
      <div className="ok-company-card-body">
        <span className="ok-company-card-logo skeleton" />
        <div className="ok-company-card-info">
          <div className="skeleton" style={{ height: 15, width: '70%', borderRadius: 6 }} />
          <div className="skeleton" style={{ height: 12, width: '50%', borderRadius: 6, marginTop: 6 }} />
        </div>
      </div>
    </div>
  );
}
