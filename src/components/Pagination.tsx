import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

interface PaginationProps {
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
}

export function Pagination({ page, totalPages, onPageChange }: PaginationProps) {
  if (totalPages <= 1) return null;

  const pages: number[] = [];
  const start = Math.max(1, page - 2);
  const end = Math.min(totalPages, page + 2);
  for (let i = start; i <= end; i++) pages.push(i);

  // Кнопка-страница в стеклянном стиле, активная — золотая капсула
  const pageBtn = (p: number) => (
    <button
      key={p}
      onClick={() => onPageChange(p)}
      className={cn(
        'h-9 min-w-9 rounded-full px-2 text-sm font-medium transition-all',
        p === page
          ? 'bg-gradient-to-r from-gold-400 to-gold-600 text-ink-950 shadow-gold-glow'
          : 'glass text-cream-100 hover:border-gold-400/40'
      )}
    >
      {p}
    </button>
  );

  return (
    <div className="flex items-center justify-center gap-1.5 py-8">
      <button
        onClick={() => onPageChange(page - 1)}
        disabled={page <= 1}
        className="glass flex h-9 w-9 items-center justify-center rounded-full text-cream-100 disabled:opacity-40 hover:border-gold-400/40"
      >
        <ChevronLeft size={18} />
      </button>

      {start > 1 && (
        <>
          {pageBtn(1)}
          {start > 2 && <span className="px-1 text-cream-100/50">…</span>}
        </>
      )}

      {pages.map((p) => pageBtn(p))}

      {end < totalPages && (
        <>
          {end < totalPages - 1 && <span className="px-1 text-cream-100/50">…</span>}
          {pageBtn(totalPages)}
        </>
      )}

      <button
        onClick={() => onPageChange(page + 1)}
        disabled={page >= totalPages}
        className="glass flex h-9 w-9 items-center justify-center rounded-full text-cream-100 disabled:opacity-40 hover:border-gold-400/40"
      >
        <ChevronRight size={18} />
      </button>
    </div>
  );
}
