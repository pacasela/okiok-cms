import { Check } from 'lucide-react';
import { OkModal } from './ui/OkModal';
import { THEME_META, getAvailableThemes, useTheme, type Theme } from '@/lib/theme';
import { cn } from '@/lib/utils';

interface ThemeDialogProps {
  open: boolean;
  onClose: () => void;
}

const SWATCH_CLASS: Record<Theme, string> = {
  light: 'ok-swatch-light',
  graphite: 'ok-swatch-graphite',
  slate: 'ok-swatch-slate',
};

/**
 * Выбор цветовой темы — сценарий шаблона «Цветовая тема»:
 * три варианта с превью-свотчем, отметкой выбранного и мгновенным
 * применением. Значение сохраняется в `board_theme`.
 */
export function ThemeDialog({ open, onClose }: ThemeDialogProps) {
  const { theme, setTheme } = useTheme();
  // Показываем только темы, которые админ не выключил в «Шаблоны и модули».
  const themes = getAvailableThemes();

  return (
    <OkModal open={open} onClose={onClose} title="Цветовая тема">
      <p className="ok-modal-copy">Выберите оформление — оно применится сразу и запомнится.</p>
      <div className="ok-theme-options">
        {themes.map((value) => {
          const active = theme === value;
          return (
            <button
              key={value}
              type="button"
              className={cn('ok-option', active && 'selected')}
              onClick={() => {
                setTheme(value);
                onClose();
              }}
              aria-pressed={active}
            >
              <span className={cn('ok-theme-swatch', SWATCH_CLASS[value])} aria-hidden="true">
                <i />
                <i />
              </span>
              <span>
                {THEME_META[value].label}
                <small>{THEME_META[value].description}</small>
              </span>
              <span>{active ? <Check size={18} /> : null}</span>
            </button>
          );
        })}
      </div>
    </OkModal>
  );
}
