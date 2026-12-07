import { Check } from 'lucide-react';
import { navigate } from '@/lib/router';
import { cn } from '@/lib/utils';

/**
 * Логотип OkiOk — переиспользуемый компонент.
 * «Oki» основным текстовым цветом + «Ok» основным синим, рядом компактный
 * круглый значок-«галочка» с синей заливкой и подпись «Доска объявлений».
 *
 * Пропсы:
 * - size — размер: sm | md | lg
 * - showSlogan — показывать подпись под логотипом
 * - slogan — текст подписи (по умолчанию «Доска объявлений»)
 * - onClick — обработчик клика (по умолчанию navigate('/'))
 * - className — дополнительные классы для внешнего контейнера
 */
interface LogoProps {
  size?: 'sm' | 'md' | 'lg';
  showSlogan?: boolean;
  slogan?: string;
  onClick?: () => void;
  className?: string;
}

const textSize: Record<NonNullable<LogoProps['size']>, string> = {
  sm: 'text-base',
  md: 'text-xl',
  lg: 'text-3xl',
};

const badgeSize: Record<NonNullable<LogoProps['size']>, string> = {
  sm: 'h-4 w-4',
  md: 'h-5 w-5',
  lg: 'h-7 w-7',
};

const checkSize: Record<NonNullable<LogoProps['size']>, number> = {
  sm: 10,
  md: 12,
  lg: 17,
};

const sloganSize: Record<NonNullable<LogoProps['size']>, string> = {
  sm: 'text-[10px]',
  md: 'text-[11px]',
  lg: 'text-xs',
};

export function Logo({ size = 'md', showSlogan = false, slogan = 'Доска объявлений', onClick, className }: LogoProps) {
  const handleClick = onClick ?? (() => navigate('/'));

  return (
    <button
      onClick={handleClick}
      className={cn('group flex shrink-0 flex-col items-start leading-tight', className)}
      aria-label="OkiOk — на главную"
    >
      {/* Строка логотипа: «Oki» + «Ok» основным синим + значок-галочка */}
      <span className="flex items-center gap-1.5">
        <span
          className={cn(
            'font-display font-bold tracking-tight text-[var(--color-text)]',
            textSize[size],
          )}
        >
          Oki
        </span>
        <span
          className={cn(
            'font-display font-bold tracking-tight text-[var(--color-primary)]',
            textSize[size],
          )}
        >
          Ok
        </span>
        {/* Компактная синяя галочка рядом с логотипом */}
        <span
          className={cn(
            'flex items-center justify-center rounded-full bg-[var(--color-primary)] text-[var(--on-primary)]',
            badgeSize[size],
          )}
        >
          <Check size={checkSize[size]} strokeWidth={3} />
        </span>
      </span>

      {/* Подпись под логотипом */}
      {showSlogan && (
        <span
          className={cn(
            'mt-0.5 hidden whitespace-nowrap font-normal normal-case text-[var(--color-text-secondary)] sm:block',
            sloganSize[size],
          )}
        >
          {slogan}
        </span>
      )}
    </button>
  );
}
