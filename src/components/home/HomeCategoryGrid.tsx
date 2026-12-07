import type { Category } from '@/lib/types';
import { categoryIcon } from '@/lib/categoryIcons';

interface HomeCategoryGridProps {
  categories: Category[];
  limit?: number;
}

export function HomeCategoryGrid({ categories, limit }: HomeCategoryGridProps) {
  const list = limit ? categories.slice(0, limit) : categories;
  return (
    <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 sm:gap-3 lg:grid-cols-6">
      {list.map((cat) => {
        const Icon = categoryIcon(cat.icon);
        return (
          <a
            key={cat.id}
            href={`/category/${cat.slug}`}
            className="flex min-h-[104px] flex-col items-center justify-center gap-2.5 rounded-2xl border border-[#E9EFF9] bg-white p-3 text-center no-underline shadow-[0_2px_12px_rgba(16,28,51,0.04)] transition-all hover:-translate-y-0.5 hover:border-[#C9D8F2] hover:shadow-[0_8px_24px_rgba(46,90,172,0.10)]"
          >
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#E8F0FE] text-[#2E5AAC]">
              <Icon size={22} strokeWidth={1.7} />
            </span>
            <span className="line-clamp-1 text-[12px] sm:text-[13px] font-medium text-[#12264A]">{cat.name}</span>
          </a>
        );
      })}
    </div>
  );
}
