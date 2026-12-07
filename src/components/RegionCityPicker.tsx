import { useMemo, useState } from 'react';
import { MapPin, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Region } from '@/lib/api';
import { useGeography } from '@/lib/useGeography';

/**
 * RegionCityPicker — иерархический селектор «регион → город».
 * Показывает регионы, внутри — их города. Данные берутся из /api/geography
 * (добавляются админом). Никаких хардкод-списков городов.
 *
 * Возвращает выбранное значение через onChange: строку города
 * (пустая строка = вся страна).
 *
 * variant="default" — поле формы, variant="header" — компактная кнопка.
 */
interface Props {
  value: string; // выбранный город ('' = вся страна)
  onChange: (city: string) => void;
  placeholder?: string;
  className?: string;
  align?: 'left' | 'right';
  variant?: 'default' | 'header';
}

export function RegionCityPicker({
  value,
  onChange,
  placeholder = 'Вся страна',
  className,
  align = 'left',
  variant = 'default',
}: Props) {
  const { regions, loading } = useGeography();
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const display = value || placeholder;
  const isHeader = variant === 'header';

  const allCities = useMemo(
    () => regions.flatMap((r) => (r.cities ?? []).map((c) => ({ ...c, regionId: r.id }))),
    [regions]
  );

  function pick(city: string) {
    onChange(city);
    setOpen(false);
  }

  return (
    <div className={cn('ok-picker', className)}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={cn(isHeader ? 'ok-picker-btn header' : 'ok-picker-btn')}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <MapPin size={16} className="ok-picker-pin" />
        <span className="ok-picker-value">{display}</span>
        <ChevronDown size={15} className={cn('ok-picker-caret', open && 'open')} />
      </button>

      {open && (
        <div className={cn('ok-dropdown', align === 'right' ? 'right' : 'left')}>
          <button
            type="button"
            onClick={() => pick('')}
            className={cn('ok-dropdown-item', value === '' && 'selected')}
          >
            Вся страна
          </button>
          <div className="ok-dropdown-divider" />

          {loading ? (
            <p className="ok-dropdown-note">Загрузка…</p>
          ) : regions.length === 0 ? (
            <p className="ok-dropdown-note">Нет доступных регионов</p>
          ) : (
            regions.map((r: Region) => {
              const isOpen = expanded[r.id];
              return (
                <div key={r.id}>
                  <button
                    type="button"
                    onClick={() => setExpanded({ ...expanded, [r.id]: !isOpen })}
                    className="ok-dropdown-group"
                  >
                    <span>{r.name}</span>
                    <ChevronDown size={14} className={cn('ok-picker-caret', isOpen && 'open')} />
                  </button>
                  {isOpen && (
                    <div className="ok-dropdown-sub">
                      {(r.cities ?? []).map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => pick(c.name)}
                          className={cn('ok-dropdown-city', value === c.name && 'selected')}
                        >
                          {c.name}
                        </button>
                      ))}
                      {(r.cities ?? []).length === 0 && (
                        <p className="ok-dropdown-note" style={{ paddingLeft: 22 }}>Городов нет</p>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}

          {allCities.length === 0 && !loading && regions.length > 0 && null}
        </div>
      )}
    </div>
  );
}
