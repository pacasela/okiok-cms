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
 * Как на референсе eClassify: две карточки (обычное / видео), подсказка про
 * рост видимости и кнопка «Далее». Обычное ведёт на форму объявления,
 * видео — в шопсы (3 бесплатно в месяц, дальше платно).
 *
 * Рендерится через createPortal в document.body: иначе модалка наследует
 * позиционирование от шапки (relative) и fixed работает относительно неё —
 * окно уезжает в угол вместо центра экрана.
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
      <div className="grid grid-cols-2 gap-3">
        <button
          onClick={() => setSelected('regular')}
          className={cn(
            'flex flex-col items-center gap-2 rounded-2xl border p-4 text-center transition-colors',
            selected === 'regular'
              ? 'border-gold-500/60 bg-gold-500/10'
              : 'border-white/10 hover:border-white/25'
          )}
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-gold-500/15">
            <Briefcase size={22} className="text-gold-400" />
          </span>
          <span className="text-sm font-semibold text-cream-50">Обычное объявление</span>
          <span className="text-xs leading-snug text-cream-100/50">Подробное объявление с фотографиями</span>
        </button>

        <button
          onClick={() => setSelected('shop')}
          className={cn(
            'flex flex-col items-center gap-2 rounded-2xl border p-4 text-center transition-colors',
            selected === 'shop'
              ? 'border-gold-500/60 bg-gold-500/10'
              : 'border-white/10 hover:border-white/25'
          )}
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-gold-500/15">
            <Play size={22} className="text-gold-400" />
          </span>
          <span className="text-sm font-semibold text-cream-50">Видео шопс</span>
          <span className="text-xs leading-snug text-cream-100/50">Короткое видео с карточкой товара</span>
        </button>
      </div>

      <p className="mt-4 text-center text-xs text-gold-400">
        Загрузка видео шопсов увеличивает видимость на 50%
      </p>

      <div className="mt-4 flex justify-end">
        <button
          onClick={handleNext}
          disabled={!selected}
          className="flex items-center gap-1.5 rounded-xl bg-gold-500 px-5 py-2.5 text-sm font-semibold text-ink-950 transition hover:bg-gold-400 disabled:opacity-40"
        >
          Далее <ArrowRight size={16} />
        </button>
      </div>
    </Modal>,
    document.body
  );
}

/**
 * Кнопка «Разместить» с выбором типа.
 *
 * Раньше сразу вела на /create. Теперь сначала спрашиваем, что именно
 * публикуем: обычное объявление или видео шопс — у них разные формы и
 * разная монетизация.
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
