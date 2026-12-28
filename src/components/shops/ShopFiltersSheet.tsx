import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { MapPin, Tag, X } from 'lucide-react';
import { fetchCategories, fetchGeography, flattenCities } from '@/lib/api';
import type { Category } from '@/lib/types';

interface ShopFiltersSheetProps {
  city: string;
  setCity: (city: string) => void;
  categoryId: string;
  setCategoryId: (id: string) => void;
  applyFilters: () => void;
  resetFilters: () => void;
  onClose: () => void;
}

/**
 * Фильтры ленты шопсов: город продавца и категория товара.
 * Справочники подгружаются при первом открытии шторки.
 */
export function ShopFiltersSheet({
  city,
  setCity,
  categoryId,
  setCategoryId,
  applyFilters,
  resetFilters,
  onClose,
}: ShopFiltersSheetProps) {
  const [categories, setCategories] = useState<Category[]>([]);
  const [cities, setCities] = useState<{ id: string; name: string }[]>([]);

  useEffect(() => {
    fetchCategories().then(setCategories).catch(() => {});
    fetchGeography()
      .then((regions) => setCities(flattenCities(regions)))
      .catch(() => {});
  }, []);

  const active = Boolean(city || categoryId);

  return (
    <motion.div
      initial={{ y: '100%' }}
      animate={{ y: 0 }}
      exit={{ y: '100%' }}
      transition={{ type: 'spring', damping: 30, stiffness: 320 }}
      className="absolute inset-x-0 bottom-0 z-50 max-h-[85%] overflow-y-auto rounded-t-3xl border-t border-white/10 bg-ink-950/95 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-xl"
      role="dialog"
      aria-modal="true"
      aria-label="Фильтры ленты"
    >
      <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-white/25" />
      <div className="flex items-center justify-between px-4 pb-2 pt-3">
        <span className="text-sm font-semibold text-cream-50">Фильтры</span>
        <div className="flex items-center gap-3">
          {active && (
            <button
              type="button"
              onClick={() => { resetFilters(); onClose(); }}
              className="text-xs text-cream-100/60 hover:text-cream-50"
            >
              Сбросить
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть фильтры"
            className="flex h-8 w-8 items-center justify-center rounded-full text-cream-100/70 hover:bg-white/10 hover:text-cream-50"
          >
            <X size={18} />
          </button>
        </div>
      </div>

      <div className="space-y-4 px-4 pb-2">
        <div>
          <label className="mb-1.5 flex items-center gap-1 text-xs font-medium text-cream-100/60">
            <MapPin size={13} /> Город продавца
          </label>
          <select value={city} onChange={(e) => setCity(e.target.value)} className="input">
            <option value="">Все города</option>
            {cities.map((c) => (
              <option key={c.id} value={c.name}>{c.name}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1.5 flex items-center gap-1 text-xs font-medium text-cream-100/60">
            <Tag size={13} /> Категория товара
          </label>
          <select
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            className="input"
          >
            <option value="">Все категории</option>
            {categories
              .filter((c) => !c.parent_id && c.is_active)
              .map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
          </select>
          {categoryId && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {categories
                .filter((c) => c.parent_id === categoryId && c.is_active)
                .map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setCategoryId(c.id)}
                    className="rounded-full border border-white/10 px-2.5 py-1 text-xs text-cream-100/70 transition-colors hover:border-gold-400/40 hover:text-gold-400"
                  >
                    {c.name}
                  </button>
                ))}
            </div>
          )}
        </div>
      </div>

      <div className="px-4 pt-2">
        <button
          type="button"
          onClick={() => { applyFilters(); onClose(); }}
          className="w-full rounded-xl bg-gold-400 py-2.5 text-sm font-semibold text-ink-950 transition hover:bg-gold-300"
        >
          Показать
        </button>
      </div>
    </motion.div>
  );
}
