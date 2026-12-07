import { LayoutGrid } from 'lucide-react';
import type { ShopFeedItem } from '@/lib/types';

interface HomeShopsRowProps {
  shops: ShopFeedItem[];
  onOpen: (id?: string) => void;
}

export function HomeShopsRow({ shops, onOpen }: HomeShopsRowProps) {
  return (
    <div className="flex gap-4 sm:gap-5 overflow-x-auto rounded-2xl bg-[#EAF1FE] p-3 pb-4 sm:p-4 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {shops.map((s) => (
        <button key={s.id} onClick={() => onOpen(s.id)} className="flex w-[84px] shrink-0 flex-col items-center gap-2 text-center">
          <span className="h-20 w-20 rounded-full border-2 border-[#C9D8F2] bg-white p-[3px] shadow-[0_2px_12px_rgba(16,28,51,0.05)]">
            <span className="block h-full w-full overflow-hidden rounded-full bg-[#F0F4FA]">
              {s.owner.avatar ? (
                <img src={s.owner.avatar} alt={s.owner.name} className="h-full w-full object-cover" loading="lazy" />
              ) : (
                <span className="flex h-full w-full items-center justify-center text-lg font-semibold text-[#2E5AAC]">{s.owner.name?.[0] || 'S'}</span>
              )}
            </span>
          </span>
          <span className="w-full truncate text-[12px] font-medium text-[#12264A]">{s.owner.name}</span>
        </button>
      ))}
      <button onClick={() => onOpen()} className="flex w-[84px] shrink-0 flex-col items-center gap-2 text-center">
        <span className="flex h-20 w-20 items-center justify-center rounded-full bg-[#D8E5FA] text-[#2E5AAC] shadow-[0_2px_12px_rgba(46,90,172,0.12)]">
          <LayoutGrid size={26} strokeWidth={1.8} />
        </span>
        <span className="w-full truncate text-[12px] font-medium text-[#12264A]">Все шопы</span>
      </button>
    </div>
  );
}
