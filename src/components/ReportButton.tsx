import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Flag, X } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { redirectToAuthCurrent } from '@/lib/router';
import { createComplaint, type ComplaintPayload } from '@/lib/api';
import type { ComplaintTargetType } from '@/lib/types';
import { cn, getErrorMessage } from '@/lib/utils';
import { toast } from '@/components/Toast';
import { useFocusTrap } from '@/lib/useFocusTrap';

/** Причины жалобы подбираются под тип цели — не каждый тип получает одинаковый список. */
const REASONS: Record<ComplaintTargetType, string[]> = {
  listing: ['Спам', 'Мошенничество', 'Запрещённый товар', 'Неполные или ложные данные', 'Другое'],
  product: ['Спам', 'Мошенничество', 'Запрещённый товар', 'Неполные или ложные данные', 'Другое'],
  message: ['Спам', 'Мошенничество', 'Оскорбление', 'Другое'],
  store: ['Спам', 'Мошенничество', 'Запрещённый товар', 'Неполные или ложные данные', 'Другое'],
  story: ['Спам', 'Мошенничество', 'Оскорбление', 'Запрещённый товар', 'Другое'],
  story_reply: ['Спам', 'Оскорбление', 'Мошенничество', 'Нецензурная лексика', 'Другое'],
  review: ['Спам', 'Оскорбление', 'Неполные или ложные данные', 'Другое'],
  user: ['Спам', 'Мошенничество', 'Оскорбление', 'Неполные или ложные данные', 'Другое'],
  auction: ['Спам', 'Мошенничество', 'Неполные или ложные данные', 'Другое'],
  conversation: ['Спам', 'Мошенничество', 'Оскорбление', 'Другое'],
};

const DEFAULT_LABELS: Record<ComplaintTargetType, string> = {
  listing: 'Пожаловаться',
  product: 'Пожаловаться на товар',
  message: 'Пожаловаться на сообщение',
  store: 'Пожаловаться на магазин',
  story: 'Пожаловаться на шопс',
  story_reply: 'Пожаловаться на комментарий',
  review: 'Пожаловаться на отзыв',
  user: 'Пожаловаться на пользователя',
  auction: 'Пожаловаться на аукцион',
  conversation: 'Пожаловаться на диалог',
};

const MODAL_TITLES: Record<ComplaintTargetType, string> = {
  listing: 'Жалоба на объявление',
  product: 'Жалоба на товар',
  message: 'Жалоба на сообщение',
  store: 'Жалоба на магазин',
  story: 'Жалоба на шопс',
  story_reply: 'Жалоба на комментарий',
  review: 'Жалоба на отзыв',
  user: 'Жалоба на пользователя',
  auction: 'Жалоба на аукцион',
  conversation: 'Жалоба на диалог',
};

export interface ReportButtonProps {
  /** Тип цели жалобы. */
  targetType: ComplaintTargetType;
  /** ID цели: listing_id / message_id / store_id / story_id / review_id / target_user_id. */
  targetId: string;
  /** Подпись кнопки и aria-label (по умолчанию — под тип цели). */
  label?: string;
  /** Внешний вид кнопки. */
  variant?: 'text' | 'button' | 'icon' | 'rail';
  /** Своя иконка вместо флажка. */
  icon?: ReactNode;
  className?: string;
  disabled?: boolean;
  /** Вызывается после успешной отправки. */
  onSuccess?: () => void;
}

/**
 * Универсальная жалоба на любой тип контента. Открывает компактную модалку
 * с причинами (зависят от targetType) и необязательными деталями, отправляет
 * POST /api/complaints. Неавторизованного пользователя ведёт на вход с возвратом.
 */
export function ReportButton({
  targetType,
  targetId,
  label,
  variant = 'text',
  icon,
  className,
  disabled,
  onSuccess,
}: ReportButtonProps) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const [sending, setSending] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  const buttonLabel = label || DEFAULT_LABELS[targetType] || 'Пожаловаться';
  const reasons = REASONS[targetType] ?? REASONS.user;

  useEffect(() => {
    if (!open) {
      setReason('');
      setDetails('');
    }
  }, [open]);

  const closeModal = useCallback(() => {
    if (!sending) setOpen(false);
  }, [sending]);

  useFocusTrap(open, panelRef, closeModal);

  function handleOpen() {
    if (!user) {
      redirectToAuthCurrent();
      return;
    }
    setOpen(true);
  }

  function buildPayload(): ComplaintPayload {
    const common = {
      reason,
      details: details.trim() || undefined,
    };
    // Оба варианта (товар и объявление) мапятся на listing_id: сервер
    // понимает target_type="listing" и проверяет существование объявления.
    switch (targetType) {
      case 'listing':
      case 'product':
        return { ...common, target_type: 'listing', listing_id: targetId };
      case 'message':
        return { ...common, target_type: 'message', message_id: targetId };
      case 'store':
        return { ...common, target_type: 'store', store_id: targetId };
      case 'story':
        return { ...common, target_type: 'story', story_id: targetId };
      case 'story_reply':
        return { ...common, target_type: 'story_reply', story_reply_id: targetId };
      case 'review':
        return { ...common, target_type: 'review', review_id: targetId };
      case 'auction':
        return { ...common, target_type: 'auction', auction_id: targetId };
      case 'conversation':
        return { ...common, target_type: 'conversation', conversation_id: targetId };
      case 'user':
      default:
        return { ...common, target_type: 'user', target_user_id: targetId };
    }
  }

  async function handleSubmit() {
    if (!reason) {
      toast.error('Укажите причину жалобы');
      return;
    }
    if (!targetId) {
      toast.error('Не удалось определить цель жалобы');
      return;
    }
    setSending(true);
    try {
      await createComplaint(buildPayload());
      toast.success('Жалоба отправлена на рассмотрение');
      setOpen(false);
      onSuccess?.();
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось отправить жалобу'));
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={handleOpen}
        disabled={disabled}
        aria-label={buttonLabel}
        title={buttonLabel}
        className={cn('report-btn', `report-btn--${variant}`, className)}
      >
        {icon ?? <Flag size={variant === 'rail' ? 22 : 16} />}
        {variant !== 'icon' && <span>{variant === 'rail' ? 'Жалоба' : buttonLabel}</span>}
      </button>

      {open && createPortal(
        <div
          className="ok-report-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !sending) setOpen(false);
          }}
        >
          <div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label={MODAL_TITLES[targetType] || 'Жалоба'}
            tabIndex={-1}
            className="ok-report-modal"
          >
            <div className="ok-report-head">
              <h3 className="ok-report-title">{MODAL_TITLES[targetType] || 'Жалоба'}</h3>
              <button
                type="button"
                className="ok-report-close"
                onClick={() => setOpen(false)}
                disabled={sending}
                aria-label="Закрыть"
              >
                <X size={18} />
              </button>
            </div>

            <div className="ok-report-body">
              <p className="ok-report-copy">Выберите причину — модератор проверит материал.</p>
              <div className="ok-report-reasons" role="radiogroup" aria-label="Причина жалобы">
                {reasons.map((item) => (
                  <label
                    key={item}
                    className={cn('ok-report-reason', reason === item && 'selected')}
                  >
                    <input
                      type="radio"
                      name="report-reason"
                      value={item}
                      checked={reason === item}
                      onChange={() => setReason(item)}
                      disabled={sending}
                    />
                    <span>{item}</span>
                  </label>
                ))}
              </div>

              <div className="ok-report-field">
                <label className="ok-report-field-label" htmlFor="report-details">
                  Детали <span className="ok-report-optional">(необязательно)</span>
                </label>
                <textarea
                  id="report-details"
                  className="ok-report-textarea"
                  value={details}
                  onChange={(e) => setDetails(e.target.value)}
                  placeholder="Что именно нарушает правила?"
                  maxLength={1000}
                  disabled={sending}
                  rows={3}
                />
              </div>

              <div className="ok-report-actions">
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setOpen(false)}
                  disabled={sending}
                >
                  Отмена
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleSubmit}
                  disabled={sending || !reason}
                >
                  {sending ? 'Отправка…' : 'Отправить жалобу'}
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}

export default ReportButton;
