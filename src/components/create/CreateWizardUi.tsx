import type { LucideIcon } from 'lucide-react';
import { motion, useReducedMotion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  ChevronRight,
  Eye,
  Lightbulb,
  MapPin,
  Save,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { cn } from '@/lib/utils';

export interface WizardStepDef {
  id: string;
  label: string;
  short: string;
  hint: string;
  Icon: LucideIcon;
}

interface WizardStepperProps {
  steps: WizardStepDef[];
  current: number;
  maxReached: number;
  done: boolean[];
  onSelect: (index: number) => void;
}

/** Горизонтальный прогресс на десктопе и компактная полоса на мобильных. */
export function WizardStepper({ steps, current, maxReached, done, onSelect }: WizardStepperProps) {
  const reduceMotion = useReducedMotion();
  const progress = Math.round(((current + 1) / steps.length) * 100);
  return (
    <div className="ok-wiz-stepper-wrap">
      <div className="ok-wiz-mobile-progress">
        <div className="ok-wiz-mobile-progress-head">
          <span>
            Шаг <b>{current + 1}</b> из {steps.length}
          </span>
          <strong>{steps[current].label}</strong>
        </div>
        <div className="ok-wiz-progress-track">
          <motion.div
            className="ok-wiz-progress-fill"
            initial={false}
            animate={{ width: `${progress}%` }}
            transition={reduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 220, damping: 30 }}
          />
        </div>
      </div>

      <div className="ok-wiz-stepper" role="tablist" aria-label="Этапы публикации">
        {steps.map((step, index) => {
          const active = index === current;
          const reachable = index <= maxReached;
          const complete = done[index] && index < steps.length - 1 && index !== current;
          const StepIcon = step.Icon;
          return (
            <button
              key={step.id}
              type="button"
              role="tab"
              aria-selected={active}
              disabled={!reachable}
              onClick={() => onSelect(index)}
              className={cn(
                'ok-wiz-step',
                active && 'is-active',
                complete && 'is-done',
                !reachable && 'is-locked',
              )}
            >
              <span className="ok-wiz-step-mark">
                {complete ? <Check size={14} strokeWidth={3} /> : <StepIcon size={15} />}
              </span>
              <span className="ok-wiz-step-text">
                <strong>{step.label}</strong>
                <small>{step.short}</small>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

interface WizardStepHeaderProps {
  index: number;
  total: number;
  Icon: LucideIcon;
  title: string;
  hint: string;
}

export function WizardStepHeader({ index, total, Icon, title, hint }: WizardStepHeaderProps) {
  return (
    <div className="ok-wiz-step-head">
      <div className="ok-wiz-step-icon">
        <Icon size={22} />
      </div>
      <div className="ok-wiz-step-head-text">
        <p className="ok-eyebrow">
          Шаг {index + 1} из {total}
        </p>
        <h2>{title}</h2>
        <p>{hint}</p>
      </div>
    </div>
  );
}

interface WizardActionsProps {
  index: number;
  total: number;
  saving: boolean;
  onBack: () => void;
  onNext: () => void;
  onPublish: () => void;
  onDraft: () => void;
}

export function WizardActions({ index, total, saving, onBack, onNext, onPublish, onDraft }: WizardActionsProps) {
  const last = index === total - 1;
  return (
    <div className="ok-wiz-actions">
      {index > 0 && (
        <button type="button" onClick={onBack} disabled={saving} className="btn btn-outline ok-wiz-back">
          <ArrowLeft size={17} /> Назад
        </button>
      )}
      <div className="ok-wiz-actions-right">
        {last ? (
          <>
            <button type="button" onClick={onDraft} disabled={saving} className="btn btn-outline">
              <Save size={16} /> В черновики
            </button>
            <button type="button" onClick={onPublish} disabled={saving} className="btn btn-primary">
              {saving ? <span className="ok-spinner" /> : <Send size={17} />}
              Опубликовать
            </button>
          </>
        ) : (
          <button type="button" onClick={onNext} disabled={saving} className="btn btn-primary">
            Продолжить <ArrowRight size={17} />
          </button>
        )}
      </div>
    </div>
  );
}

export interface WizardPreviewData {
  images: string[];
  title: string;
  description: string;
  priceLabel: string;
  city: string;
  categoryPath: string;
  conditionLabel: string;
  /** Human-readable characteristics. Sensitive fields are excluded by caller. */
  summary?: string;
  videoUrl?: string;
}

/** Мини-карточка объявления: продавец видит, что получится на сайте. */
export function WizardPreview({ data }: { data: WizardPreviewData }) {
  const cover = data.images[0];
  return (
    <section className="ok-wiz-aside-card ok-wiz-preview">
      <div className="ok-wiz-preview-head">
        <Eye size={15} /> Предпросмотр
      </div>
      <div className="ok-wiz-preview-card">
        <div className="ok-wiz-preview-media">
          {cover ? (
            <img src={cover} alt="" />
          ) : (
            <div className="ok-wiz-preview-empty">
              <Camera size={24} />
              <span>Добавьте фото</span>
            </div>
          )}
          {data.images.length > 1 && <span className="ok-wiz-preview-count">+{data.images.length - 1}</span>}
        </div>
        <div className="ok-wiz-preview-info">
          <strong className={cn(!data.title && 'is-placeholder')}>
            {data.title || 'Название объявления'}
          </strong>
          <b className={cn(!data.priceLabel && 'is-placeholder')}>
            {data.priceLabel || 'Цена не указана'}
          </b>
          {data.categoryPath && <span className="ok-wiz-preview-path">{data.categoryPath}</span>}
          {data.summary && <span className="ok-cls-preview-summary">{data.summary}</span>}
          <span className="ok-wiz-preview-meta">
            {data.city || 'Город не выбран'}
            {data.conditionLabel ? ` · ${data.conditionLabel}` : ''}
          </span>
          {data.videoUrl && <span className="ok-cls-preview-video">Видео добавлено</span>}
        </div>
      </div>
      <p className="ok-wiz-preview-note">Так объявление будут видеть покупатели в результатах поиска.</p>
    </section>
  );
}

interface WizardChecklistProps {
  steps: WizardStepDef[];
  current: number;
  done: boolean[];
  onSelect: (index: number) => void;
}

export function WizardChecklist({ steps, current, done, onSelect }: WizardChecklistProps) {
  const remaining = steps.slice(0, -1).filter((_, i) => !done[i]).length;
  return (
    <section className="ok-wiz-aside-card ok-wiz-checklist">
      <div className="ok-wiz-aside-title">
        <ShieldCheck size={16} />
        <strong>Готовность объявления</strong>
      </div>
      <div className="ok-wiz-checklist-count">
        {remaining === 0 ? 'Все основные поля заполнены' : `Осталось заполнить: ${remaining}`}
      </div>
      <div className="ok-wiz-checklist-list">
        {steps.slice(0, -1).map((step, index) => (
          <button
            key={step.id}
            type="button"
            onClick={() => onSelect(index)}
            className={cn('ok-wiz-check-item', done[index] && 'is-done', current === index && 'is-current')}
          >
            <span className="ok-wiz-check-mark">{done[index] ? <Check size={12} strokeWidth={3} /> : index + 1}</span>
            <span>{step.label}</span>
            <ChevronRight size={14} />
          </button>
        ))}
      </div>
    </section>
  );
}

export function WizardTips() {
  const tips = [
    'Сделайте главное фото при дневном свете — так объявление заметнее.',
    'В заголовке укажите модель, размер или главное преимущество.',
    'Опишите состояние честно: это снизит количество лишних вопросов.',
  ];
  return (
    <section className="ok-wiz-aside-card ok-wiz-tips">
      <div className="ok-wiz-aside-title">
        <Lightbulb size={16} />
        <strong>Советы</strong>
      </div>
      <ul>
        {tips.map((tip) => (
          <li key={tip}>{tip}</li>
        ))}
      </ul>
    </section>
  );
}

interface WizardSummaryRowProps {
  label: string;
  value: string;
  onEdit: () => void;
}

export function WizardSummaryRow({ label, value, onEdit }: WizardSummaryRowProps) {
  return (
    <div className="ok-wiz-summary-row">
      <div>
        <span>{label}</span>
        <strong className={cn(!value && 'is-placeholder')}>{value || 'Не заполнено'}</strong>
      </div>
      <button type="button" onClick={onEdit}>
        Изменить
      </button>
    </div>
  );
}

export function WizardReviewHead() {
  return (
    <div className="ok-wiz-review-head">
      <MapPin size={16} />
      <span>Проверьте данные — после публикации объявление уйдёт на модерацию.</span>
    </div>
  );
}
