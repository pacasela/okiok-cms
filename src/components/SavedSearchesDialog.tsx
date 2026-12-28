import { useEffect, useState } from 'react';
import { Bell, BellOff, Trash2, BookmarkPlus } from 'lucide-react';
import { OkModal } from './ui/OkModal';
import {
  createSavedSearch,
  deleteSavedSearch,
  fetchSavedSearches,
  updateSavedSearch,
  type SavedSearch,
} from '@/lib/api';
import { getErrorMessage } from '@/lib/utils';
import type { Category } from '@/lib/types';

interface SavedSearchesDialogProps {
  open: boolean;
  onClose: () => void;
  /** Критерии текущего поиска для сохранения. */
  currentParams: SavedSearch['params'];
  /** Подпись текущего поиска (категория, город, запрос). */
  currentTitle: string;
  categories: Category[];
}

/** Человекочитаемое описание критериев подписки. */
function describeParams(params: SavedSearch['params'], categories: Category[]): string {
  const parts: string[] = [];
  const cat = params.categoryId ? categories.find((c) => c.id === params.categoryId) : null;
  if (cat) parts.push(cat.name);
  if (params.q) parts.push(`«${params.q}»`);
  if (params.city) parts.push(params.city);
  if (params.priceMin != null || params.priceMax != null) {
    parts.push(`${params.priceMin ?? 0}–${params.priceMax ?? '∞'} ₽`);
  }
  return parts.join(' · ') || 'Все объявления';
}

/**
 * Сохранённые поиски: сохранить текущие критерии, включать/выключать
 * уведомления и удалять подписки. Уведомления приходят при появлении
 * нового активного объявления, подходящего под критерии.
 */
export function SavedSearchesDialog({
  open,
  onClose,
  currentParams,
  currentTitle,
  categories,
}: SavedSearchesDialogProps) {
  const [searches, setSearches] = useState<SavedSearch[]>([]);
  const [title, setTitle] = useState(currentTitle);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const hasCriteria = Object.keys(currentParams).length > 0;

  useEffect(() => {
    if (!open) return;
    setTitle(currentTitle);
    setError('');
    fetchSavedSearches().then(setSearches).catch(() => setSearches([]));
  }, [open, currentTitle]);

  async function handleCreate() {
    setBusy(true);
    setError('');
    try {
      const created = await createSavedSearch({ title: title.trim() || currentTitle, params: currentParams });
      setSearches((prev) => [created, ...prev]);
      setTitle(currentTitle);
    } catch (e) {
      setError(getErrorMessage(e, 'Не удалось сохранить поиск'));
    } finally {
      setBusy(false);
    }
  }

  async function handleToggle(search: SavedSearch) {
    try {
      const updated = await updateSavedSearch(search.id, { notify: !search.notify });
      setSearches((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    } catch (e) {
      setError(getErrorMessage(e, 'Не удалось изменить подписку'));
    }
  }

  async function handleDelete(search: SavedSearch) {
    try {
      await deleteSavedSearch(search.id);
      setSearches((prev) => prev.filter((s) => s.id !== search.id));
    } catch (e) {
      setError(getErrorMessage(e, 'Не удалось удалить подписку'));
    }
  }

  return (
    <OkModal open={open} onClose={onClose} title="Подписки на поиск">
      <p className="ok-modal-copy">
        Сохраните поиск — и получите уведомление, когда появится подходящее объявление.
      </p>

      <label className="block text-xs font-semibold text-[var(--muted)]" htmlFor="saved-search-title">
        Название
      </label>
      <input
        id="saved-search-title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        maxLength={120}
        placeholder="Например: Toyota в Москве"
        className="mt-1 mb-3 w-full rounded-[14px] border border-[var(--outline)] bg-[var(--low)] px-4 py-2.5 text-sm text-[var(--text)] outline-none focus:border-[var(--primary)]"
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <span className="text-xs text-[var(--muted)]">
          {hasCriteria ? describeParams(currentParams, categories) : 'Сначала выберите фильтры или категорию'}
        </span>
        <button
          type="button"
          className="btn btn-primary"
          style={{ height: 38, padding: '0 16px', fontSize: 13 }}
          disabled={busy || !hasCriteria}
          onClick={() => void handleCreate()}
        >
          <BookmarkPlus size={16} />
          {busy ? 'Сохраняем…' : 'Сохранить текущий поиск'}
        </button>
      </div>

      {error && (
        <p className="mb-3 text-xs font-medium text-[var(--error)]" role="alert">{error}</p>
      )}

      {searches.length === 0 ? (
        <p className="text-sm text-[var(--muted)]">Сохранённых поисков пока нет.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {searches.map((s) => (
            <li
              key={s.id}
              className="flex items-center gap-3 rounded-[14px] border border-[var(--outline)] bg-[var(--low)] px-3 py-2"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-[var(--text)]">
                  {s.title || describeParams(s.params, categories)}
                </p>
                <p className="truncate text-xs text-[var(--muted)]">
                  {describeParams(s.params, categories)}
                </p>
              </div>
              <button
                type="button"
                className="ok-icon-btn"
                onClick={() => void handleToggle(s)}
                aria-pressed={s.notify}
                aria-label={s.notify ? 'Выключить уведомления' : 'Включить уведомления'}
                title={s.notify ? 'Уведомления включены' : 'Уведомления выключены'}
                style={{ color: s.notify ? 'var(--primary)' : 'var(--muted)' }}
              >
                {s.notify ? <Bell size={16} /> : <BellOff size={16} />}
              </button>
              <button
                type="button"
                className="ok-icon-btn"
                onClick={() => void handleDelete(s)}
                aria-label="Удалить подписку"
                style={{ color: 'var(--error)' }}
              >
                <Trash2 size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </OkModal>
  );
}
