import { Plus } from 'lucide-react';

interface HomeHeroProps {
  title?: string;
  subtitle?: string;
  ctaText?: string;
  paidText?: string;
  showCTA?: boolean;
  showPaid?: boolean;
  onCTA?: () => void;
  onPaid?: () => void;
}

export function HomeHero({
  title = 'Найдите всё, что нужно',
  subtitle = 'Покупайте и продавайте на OkiOk',
  ctaText = 'Разместить объявление',
  paidText = 'Платные услуги',
  showCTA = true,
  showPaid = true,
  onCTA,
  onPaid,
}: HomeHeroProps) {
  return (
    <section className="relative overflow-hidden rounded-[24px] sm:rounded-[28px] bg-[linear-gradient(120deg,#EAF1FE_0%,#DCE9FD_55%,#E8F0FE_100%)] px-5 py-9 sm:px-8 sm:py-12 md:py-14">
      <div className="pointer-events-none absolute -left-16 -top-20 h-56 w-56 rounded-full bg-white/40 blur-2xl" aria-hidden />
      <div className="pointer-events-none absolute -bottom-24 -right-10 h-64 w-64 rounded-full bg-white/30 blur-2xl" aria-hidden />
      <div className="relative z-[1] mx-auto max-w-3xl text-center">
        <h1 className="text-[28px] leading-[1.12] font-bold tracking-[-0.02em] text-[#12264A] sm:text-[38px] md:text-[44px]">{title}</h1>
        <p className="mt-3 text-[15px] sm:text-lg text-[#5A6B87]">{subtitle}</p>
        {(showCTA || showPaid) && (
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            {showCTA && (
              <button onClick={onCTA} className="inline-flex items-center gap-2 rounded-full bg-[#2E5AAC] px-6 py-3 text-sm font-semibold text-white shadow-[0_8px_24px_rgba(46,90,172,0.30)] transition-colors hover:bg-[#244A8E]">
                <Plus size={17} strokeWidth={2.5} />
                {ctaText}
              </button>
            )}
            {showPaid && (
              <button onClick={onPaid} className="inline-flex items-center gap-2 rounded-full border border-[#C9D8F2] bg-white/70 px-6 py-3 text-sm font-semibold text-[#2E5AAC] transition-colors hover:bg-white">
                {paidText}
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
