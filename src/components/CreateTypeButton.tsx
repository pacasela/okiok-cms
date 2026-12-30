import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Briefcase, Play, ArrowRight, Plus } from 'lucide-react';
import { Modal } from '@/components/Modal';
import { navigate } from '@/lib/router';
import { cn } from '@/lib/utils';

export type CreateType = 'regular' | 'shop';

interface CreateTypeModalProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Выбор типа публикации по кнопке «Разместить».
 *
 * Две равные по размеру карточки (обычное объявление / видео шопс) в
 * оформлении текущей темы (светлая/тёмная). Обычное ведёт на форму
 * объявления, видео — в шопсы (3 бесплатно в месяц, дальше платно).
 */
export function CreateTypeModal({ open, onClose }: CreateTypeModalProps) {
  const [selected, setSelected] = useState<CreateType | null>(null);

  function handleNext() {
    if (!selected) return;
    onClose();
    navigate(selected === 'regular' ? '/create' : '/dashboard/stories');
  }

  if (!open) return null;

  return createPortal(
    <Modal open={open} onClose={onClose} title="Выберите тип" size="sm">
      <div className="ok-create-type-grid">
        <button
          type="button"
          onClick={() => setSelected('regular')}
          aria-pressed={selected === 'regular'}
          className={cn('ok-create-type-card', selected === 'regular' && 'is-selected')}
        >
          <span className="ok-create-type-icon">
            <Briefcase size={22} />
          </span>
          <span className="ok-create-type-title">Обычное объявление</span>
          <span className="ok-create-type-desc">Подробное объявление с фотографиями</span>
        </button>

        <button
          type="button"
          onClick={() => setSelected('shop')}
          aria-pressed={selected === 'shop'}
          className={cn('ok-create-type-card', selected === 'shop' && 'is-selected')}
        >
          <span className="ok-create-type-icon">
            <Play size={22} />
          </span>
          <span className="ok-create-type-title">Видео шопс</span>
          <span className="ok-create-type-desc">Короткое видео с карточкой товара</span>
        </button>
      </div>

      <p className="ok-create-type-note">
        Загрузка видео шопсов увеличивает видимость на 50%
      </p>

      <div className="mt-4 flex justify-end">
        <button onClick={handleNext} disabled={!selected} className="btn btn-primary" style={{ minHeight: 40 }}>
          Далее <ArrowRight size={16} />
        </button>
      </div>
    </Modal>,
    document.body
  );
}

/**
 * Кнопка «Разместить» с выбором типа публикации.
 */
export function CreateTypeButton({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)} className={className} aria-label="Разместить">
        <Plus size={18} />
        <span>Разместить</span>
      </button>
      <CreateTypeModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}
