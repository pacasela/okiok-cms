import { Check } from 'lucide-react';
import { OkModal } from './ui/OkModal';
import { CategoryGrid } from './CategoryGrid';
import { navigate } from '@/lib/router';
import type { Category } from '@/lib/types';

interface CatalogDialogProps {
  open: boolean;
  onClose: () => void;
  categories: Category[];
  /** Слаг раздела, в котором находится пользователь (подсветка плитки). */
  activeSlug?: string;
}

/**
 * «Каталог объявлений» — сценарий шаблона: модальное окно с плитками
 * категорий (3 колонки внутри модалки) и кнопкой «Все объявления».
 * Категории — реальные, из API.
 */
export function CatalogDialog({ open, onClose, categories, activeSlug }: CatalogDialogProps) {
  const roots = categories.filter((c) => !c.parent_id && c.is_active);

  return (
    <OkModal open={open} onClose={onClose} title="Каталог объявлений">
      <p className="ok-modal-copy">Выберите, что хотите найти.</p>

      {roots.length > 0 ? (
        <CategoryGrid
          categories={roots}
          selectedSlug={activeSlug}
          onSelect={(cat) => {
            onClose();
            navigate(`/category/${cat.slug}`);
          }}
        />
      ) : (
        <p className="ok-muted">Категории пока не добавлены.</p>
      )}

      <div className="ok-form-actions">
        <button
          type="button"
          className="btn btn-tonal"
          onClick={() => {
            onClose();
            navigate('/search');
          }}
        >
          <Check size={18} />
          Все объявления
        </button>
      </div>
    </OkModal>
  );
}
