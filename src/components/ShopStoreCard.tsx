import { ArrowRight, BadgeCheck, Star, Store } from 'lucide-react';
import type { Company } from '@/lib/types';
import { navigate } from '@/lib/router';
import { VerifiedIcon } from '@/components/VerifiedIcon';

type ShopShowcaseLayout = 'single' | 'pair' | 'carousel';

interface ShopStoreCardProps {
  company: Company;
  layout?: ShopShowcaseLayout;
}

/**
 * Витрина магазина в блоке «Шопы» на главной.
 * Использует только реальные данные компании: баннер/обложку, логотип,
 * название, рейтинг, отзывы, количество товаров и описание (если есть).
 * Внешний вид адаптируется под число карточек: одна — широкая презентация,
 * две — сбалансированная пара, три и более — элемент горизонтальной карусели.
 */
export function ShopStoreCard({ company, layout = 'carousel' }: ShopStoreCardProps) {
  const banner = company.cover_image || null;
  const logo = company.logo || null;
  const initial = (company.name || '?').trim().charAt(0).toUpperCase() || '?';
  const rating = Number(company.rating ?? 0);
  const description = (company.description ?? '').trim();

  return (
    <button
      type="button"
      className={`ok-shop-showcase ok-shop-showcase--${layout}${company.is_vip_magazine ? ' ok-shop-showcase--vip' : ''}`}
      onClick={() => navigate(`/company/${company.slug}`)}
      aria-label={`Открыть магазин ${company.name}`}
    >
      <span className={`ok-shop-showcase-banner${banner ? '' : ' ok-shop-showcase-banner--soft'}`}>
        {banner ? (
          <img src={banner} alt="" loading="lazy" className="ok-shop-showcase-banner-img" />
        ) : logo ? (
          <>
            <img src={logo} alt="" loading="lazy" className="ok-shop-showcase-banner-fallback" aria-hidden="true" />
            <span className="ok-shop-showcase-banner-tint" aria-hidden="true" />
          </>
        ) : (
          <span className="ok-shop-showcase-banner-pattern" aria-hidden="true">
            <Store size={34} />
          </span>
        )}

        <span className="ok-shop-showcase-badges">
          {company.is_vip_magazine ? (
            <span className="ok-shop-showcase-badge ok-shop-showcase-badge--vip">
              <Star size={11} fill="currentColor" /> VIP-магазин
            </span>
          ) : company.is_promoted ? (
            <span className="ok-shop-showcase-badge ok-shop-showcase-badge--verified">
              <BadgeCheck size={12} /> Рекомендуем
            </span>
          ) : null}
        </span>

        <span className="ok-shop-showcase-logo" aria-hidden="true">
          {logo ? <img src={logo} alt="" loading="lazy" /> : <span>{initial}</span>}
        </span>
      </span>

      <span className="ok-shop-showcase-body">
        <span className="ok-shop-showcase-main">
          <strong className="ok-shop-showcase-name">{company.name}<VerifiedIcon company={company} /></strong>
          <span className="ok-shop-showcase-meta">
            <span className="ok-shop-showcase-rating">
              <Star size={13} fill="currentColor" />
              <span>{rating.toFixed(1)}</span>
            </span>
          </span>
          {layout !== 'carousel' && description && (
            <span className="ok-shop-showcase-desc">{description}</span>
          )}
        </span>

        <span className="ok-shop-showcase-cta" aria-hidden="true">
          <span>В магазин</span>
          <ArrowRight size={14} />
        </span>
      </span>
    </button>
  );
}

export function ShopStoreCardSkeleton({ layout = 'carousel' }: { layout?: ShopShowcaseLayout }) {
  return (
    <div className={`ok-shop-showcase ok-shop-showcase--${layout} ok-shop-showcase--skeleton`} aria-hidden="true">
      <span className="ok-shop-showcase-banner skeleton" />
      <span className="ok-shop-showcase-body">
        <span className="ok-shop-showcase-main">
          <span className="skeleton" style={{ height: 18, width: '62%', borderRadius: 8 }} />
          <span className="skeleton" style={{ height: 13, width: '48%', borderRadius: 6, marginTop: 10 }} />
          {layout !== 'carousel' && (
            <span className="skeleton" style={{ height: 12, width: '92%', borderRadius: 6, marginTop: 10 }} />
          )}
        </span>
        <span className="skeleton" style={{ height: 34, width: 112, borderRadius: 999, flexShrink: 0 }} />
      </span>
    </div>
  );
}
