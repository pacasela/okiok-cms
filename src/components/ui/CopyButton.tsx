import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Check, Copy } from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from '@/components/Toast';

interface CopyButtonProps {
  value: string;
  /** Подпись для aria-label и toast, например "Телефон" */
  label?: string;
  className?: string;
  /** Размер иконки */
  iconSize?: number;
  /** Показывать toast при успехе/ошибке (по умолчанию только inline-иконка) */
  showToast?: boolean;
  /** Текст успеха для toast */
  successText?: string;
  children?: ReactNode;
}

export function CopyButton({
  value,
  label = 'Значение',
  className,
  iconSize = 15,
  showToast = false,
  successText,
  children,
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);
  const reduceMotion = useReducedMotion();

  useEffect(() => () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
  }, []);

  const handleCopy = useCallback(async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        const ta = document.createElement('textarea');
        ta.value = value;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopied(true);
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 1800);
      if (showToast) toast.success(successText || `${label} скопирован`);
    } catch {
      if (showToast) toast.error('Не удалось скопировать');
      else toast.error(`Не удалось скопировать — выделите ${label.toLowerCase()} вручную`);
    }
  }, [value, label, showToast, successText]);

  const icon = copied ? <Check size={iconSize} /> : <Copy size={iconSize} />;

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={cn(className)}
      aria-label={copied ? `${label} скопирован` : `Скопировать: ${label}`}
      title={copied ? 'Скопировано' : `Скопировать: ${label}`}
    >
      {children ?? (
        <span className="relative inline-flex items-center justify-center">
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={copied ? 'ok' : 'copy'}
              initial={reduceMotion ? false : { opacity: 0, scale: 0.6, rotate: -20 }}
              animate={{ opacity: 1, scale: 1, rotate: 0 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.6, rotate: 20 }}
              transition={{ duration: 0.16 }}
              className="inline-flex"
            >
              {icon}
            </motion.span>
          </AnimatePresence>
        </span>
      )}
    </button>
  );
}
