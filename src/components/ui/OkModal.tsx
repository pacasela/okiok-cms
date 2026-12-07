import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useFocusTrap } from '@/lib/useFocusTrap';

interface OkModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** Широкая модалка шаблона (.modal.wide) — 880px. */
  wide?: boolean;
  /** Дополнительный класс на панели. */
  className?: string;
}

/**
 * OkModal — модальное окно в точном оформлении шаблона OkiOk.
 * Рендерится через портал в body; Esc/клик по подложке закрывают окно,
 * фокус удерживается внутри (focus trap) и возвращается при закрытии.
 */
export function OkModal({ open, onClose, title, children, wide, className }: OkModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  useFocusTrap(open, panelRef, onClose);

  if (!open) return null;

  return createPortal(
    <div
      className="ok-modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className={cn('ok-modal', wide && 'wide', className)}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
      >
        <div className="ok-modal-top">
          <h2>{title}</h2>
          <button type="button" className="ok-icon-btn" onClick={onClose} aria-label="Закрыть">
            <X />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body
  );
}
