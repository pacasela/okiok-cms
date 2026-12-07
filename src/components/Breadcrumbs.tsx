import { ChevronRight, Home } from 'lucide-react';
import { navigate } from '@/lib/router';

interface BreadcrumbItem {
  label: string;
  path?: string;
}

export function Breadcrumbs({ items }: { items: BreadcrumbItem[] }) {
  return (
    <nav className="flex items-center gap-1 overflow-x-auto py-3 text-sm">
      <button onClick={() => navigate('/')} className="flex items-center gap-1 text-cream-100/50 hover:text-gold-400">
        <Home size={14} /> <span className="hidden sm:inline">Главная</span>
      </button>
      {items.map((item, i) => (
        <div key={i} className="flex items-center gap-1">
          <ChevronRight size={14} className="shrink-0 text-cream-100/30" />
          {item.path ? (
            <button onClick={() => navigate(item.path!)} className="whitespace-nowrap text-cream-100/60 hover:text-gold-400">
              {item.label}
            </button>
          ) : (
            <span className="whitespace-nowrap font-medium text-cream-50">{item.label}</span>
          )}
        </div>
      ))}
    </nav>
  );
}
