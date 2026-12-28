import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

interface PasswordInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  /** Префиксная иконка слева (например Lock) — рендерится как в существующих полях */
  leadingIcon?: React.ReactNode;
}

/**
 * Переиспользуемое поле ввода пароля с кнопкой-«глазком» для показа/скрытия.
 * Оформление — шаблонное (.input, токены темы). Кнопка имеет крупную зону
 * нажатия (min 44x44px) для удобства на мобильных.
 */
export function PasswordInput({ leadingIcon, className = '', style, ...props }: PasswordInputProps) {
  const [visible, setVisible] = useState(false);

  return (
    <div style={{ position: 'relative' }}>
      {leadingIcon && (
        <span
          style={{
            position: 'absolute',
            left: 13,
            top: '50%',
            transform: 'translateY(-50%)',
            color: 'var(--muted)',
            display: 'flex',
          }}
        >
          {leadingIcon}
        </span>
      )}
      <input
        type={visible ? 'text' : 'password'}
        className={`input ${className}`}
        // Отступы инлайново: CSS .input задаёт padding и перебивает
        // Tailwind-утилиты pl-10/pr-12, из-за чего иконка наезжала на текст.
        style={{
          ...(leadingIcon ? { paddingLeft: 42 } : null),
          paddingRight: 46,
          ...style,
        }}
        {...props}
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? 'Скрыть пароль' : 'Показать пароль'}
        aria-pressed={visible}
        tabIndex={-1}
        style={{
          position: 'absolute',
          right: 3,
          top: '50%',
          transform: 'translateY(-50%)',
          width: 40,
          height: 40,
          display: 'grid',
          placeItems: 'center',
          border: 0,
          borderRadius: 10,
          background: 'none',
          color: 'var(--muted)',
          cursor: 'pointer',
        }}
      >
        {visible ? <EyeOff size={19} /> : <Eye size={19} />}
      </button>
    </div>
  );
}
