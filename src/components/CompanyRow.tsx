import { BadgeCheck, ChevronRight, Star, Store } from 'lucide-react';
import type { Company } from '@/lib/types';

/**
 * Компактная строка магазина — вместо отдельной стеклянной карточки.
 * Логотип, название, описание и метрики в одну строку, разделитель — снизу.
 */
export function CompanyRow({ company }: { company: Company }) {
  const rating = Number(company.rating ?? 0);
  return (
    <a
      href={`/company/${company.slug}`}
      className="flex items-center gap-3.5 border-b border-white/[0.06] py-4 no-underline transition-colors hover:bg-white/[0.02] sm:gap-4"
    >
      <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-gradient-to-br from-gold-500 to-coral-400 text-white sm:h-14 sm:w-14">
        {company.logo ? (
          <img src={company.logo} alt="" loading="lazy" className="h-full w-full object-cover" />
        ) : (
          <Store size={22} />
        )}
      </div>

      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 truncate font-semibold text-cream-50">
          {company.name}
          {company.is_verified && <BadgeCheck size={15} className="shrink-0 text-gold-400" />}
        </p>
        {company.description && (
          <p className="mt-0.5 line-clamp-1 text-sm text-cream-100/50">{company.description}</p>
        )}
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-cream-100/45">
          <span className="flex items-center gap-1">
            <Star size={12} className="fill-gold-400 text-gold-400" />
            {rating.toFixed(1)}
          </span>
          {(company.listing_count ?? 0) > 0 && (
            <span>
              {company.listing_count}{' '}
              {company.listing_count === 1 ? 'объявление' : 'объявлений'}
            </span>
          )}
          {(company.subscriber_count ?? 0) > 0 && (
            <span>{company.subscriber_count} подписчиков</span>
          )}
        </div>
      </div>

      <ChevronRight size={18} className="shrink-0 text-cream-100/30" />
    </a>
  );
}
