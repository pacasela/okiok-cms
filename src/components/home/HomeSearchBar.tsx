import { useState } from 'react';
import { Search } from 'lucide-react';
import { RegionCityPicker } from '@/components/RegionCityPicker';

interface HomeSearchBarProps {
  onSearch: (query: string, city: string) => void;
  initialQuery?: string;
  initialCity?: string;
}

export function HomeSearchBar({ onSearch, initialQuery = '', initialCity = '' }: HomeSearchBarProps) {
  const [query, setQuery] = useState(initialQuery);
  const [city, setCity] = useState(initialCity);

  function submit(e?: React.FormEvent) {
    e?.preventDefault();
    onSearch(query.trim(), city);
  }

  return (
    <form onSubmit={submit} className="flex items-center gap-2.5 sm:gap-3">
      <div className="flex h-12 sm:h-14 min-w-0 flex-1 items-center gap-2.5 rounded-full border border-[#E3EAF6] bg-white px-4 sm:px-5 shadow-[0_2px_12px_rgba(16,28,51,0.05)]">
        <Search size={18} className="shrink-0 text-[#7A8595]" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Поиск объявлений"
          className="min-w-0 flex-1 bg-transparent text-sm sm:text-[15px] text-[#12264A] placeholder:text-[#8A96A8] outline-none"
        />
        <span className="hidden sm:block h-5 w-px bg-[#E5EAF3]" />
        <div className="hidden sm:block shrink-0 max-w-[200px]">
          <RegionCityPicker value={city} onChange={setCity} placeholder="Все регионы" className="text-[#12264A]" />
        </div>
      </div>
      <button type="submit" className="hidden sm:inline-flex h-12 sm:h-14 shrink-0 items-center justify-center rounded-full bg-[#2E5AAC] px-7 sm:px-9 text-sm sm:text-[15px] font-semibold text-white shadow-[0_8px_24px_rgba(46,90,172,0.28)] transition-colors hover:bg-[#244A8E]">
        Найти
      </button>
      <button type="button" onClick={() => submit()} className="sm:hidden inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#2E5AAC] text-white shadow-[0_4px_20px_rgba(46,90,172,0.2)]" aria-label="Искать">
        <Search size={19} />
      </button>
    </form>
  );
}
