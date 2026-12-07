import { useMemo, useState } from 'react';
import { Check, ChevronDown, MapPin } from 'lucide-react';
import { OkModal } from './ui/OkModal';
import { useGeography } from '@/lib/useGeography';
import { cn } from '@/lib/utils';

interface RegionDialogProps {
  open: boolean;
  onClose: () => void;
  /** Текущий выбранный город ('' = вся страна). */
  value: string;
  onChange: (city: string) => void;
}

/**
 * Выбор региона — сценарий шаблона «Выберите регион».
 * Регионы и города берутся из реального /api/geography, а не из демо-списка.
 */
export function RegionDialog({ open, onClose, value, onChange }: RegionDialogProps) {
  const { regions, loading } = useGeography();
  const [expanded, setExpanded] = useState<string | null>(null);

  const selectedRegion = useMemo(() => {
    if (!value) return null;
    return regions.find((r) => (r.cities ?? []).some((c) => c.name === value)) ?? null;
  }, [regions, value]);

  const activeRegionId = expanded ?? selectedRegion?.id ?? null;

  function pick(city: string) {
    onChange(city);
    onClose();
  }

  return (
    <OkModal open={open} onClose={onClose} title="Выберите регион">
      <p className="ok-modal-copy">Покажем объявления в выбранном регионе.</p>

      {loading ? (
        <p className="ok-muted">Загрузка регионов…</p>
      ) : (
        <div className="ok-region-options">
          <button
            type="button"
            className={cn('ok-option', value === '' && 'selected')}
            onClick={() => pick('')}
          >
            <MapPin size={18} />
            <strong>Вся страна</strong>
            <span>{value === '' ? <Check size={18} /> : null}</span>
          </button>

          {regions.length === 0 && (
            <p className="ok-muted" style={{ fontSize: 12.5, padding: '4px 2px' }}>
              Регионы пока не добавлены.
            </p>
          )}

          {regions.map((region) => {
            const cities = region.cities ?? [];
            const isOpen = activeRegionId === region.id;
            const hasSelectedCity = cities.some((c) => c.name === value);
            return (
              <div key={region.id}>
                <button
                  type="button"
                  className={cn('ok-option', hasSelectedCity && 'selected')}
                  onClick={() => setExpanded(isOpen ? '' : region.id)}
                  aria-expanded={isOpen}
                >
                  <MapPin size={18} />
                  <strong>{region.name}</strong>
                  <span>
                    {hasSelectedCity ? (
                      <Check size={18} />
                    ) : (
                      <ChevronDown
                        size={18}
                        style={{ transform: isOpen ? 'rotate(180deg)' : undefined }}
                      />
                    )}
                  </span>
                </button>

                {isOpen && cities.length > 0 && (
                  <div style={{ display: 'grid', gap: 6, padding: '8px 0 4px 24px' }}>
                    {cities.map((city) => (
                      <button
                        key={city.id}
                        type="button"
                        className={cn('ok-option', value === city.name && 'selected')}
                        style={{ minHeight: 48, padding: '10px 14px' }}
                        onClick={() => pick(city.name)}
                      >
                        <span>{city.name}</span>
                        <span>{value === city.name ? <Check size={16} /> : null}</span>
                      </button>
                    ))}
                  </div>
                )}
                {isOpen && cities.length === 0 && (
                  <p className="ok-muted" style={{ padding: '8px 0 4px 24px', fontSize: 12 }}>
                    Городов пока нет
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </OkModal>
  );
}
