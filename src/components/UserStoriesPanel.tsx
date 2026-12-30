
import { getErrorMessage } from '@/lib/utils';
import { useEffect, useState, useCallback } from 'react';
import { Plus, Trash2, Eye, Film, Clock } from 'lucide-react';
import { toast } from '@/components/Toast';
import { useAuth } from '@/lib/auth';
import { navigate } from '@/lib/router';
import {
  getUserStories, createUserStory, deleteUserStory, extendUserStory, uploadFile,
  fetchStoryQuota, fetchCategories, createListing, fetchCategoryFilters,
} from '@/lib/api';
import { extractVideoCover } from '@/lib/extractVideoCover';
import type { UserStory, Category, CategoryFilter } from '@/lib/types';
import { cn, formatPrice } from '@/lib/utils';
import { CategoryFilterFields, type FilterValues } from '@/components/CategoryFilterFields';

const VIDEO_MAX_SECONDS = parseInt(import.meta.env.VITE_STORY_VIDEO_MAX_SECONDS ?? '180', 10);
const VIDEO_MAX_MB = parseInt(import.meta.env.VITE_STORY_VIDEO_MAX_MB ?? '500', 10);

const ACCEPTED_VIDEO = ['video/mp4', 'video/webm', 'video/quicktime', 'video/ogg'];

/** Продление стоит столько же, сколько публикация. */
const SHOP_EXTEND_PRICE = 100;

interface UserStoriesPanelProps {
  onStoryCreated?: () => void;
}

/**
 * Публикация личного шопса.
 *
 * Только видео (фото не пропускаем). Товар создаётся прямо в форме —
 * это новый объявление, а не реклама существующего. В ленте под видео
 * появляется карточка товара с ценой и кнопкой «Написать продавцу».
 */
export function UserStoriesPanel({ onStoryCreated }: UserStoriesPanelProps) {
  const { user } = useAuth();
  const [stories, setStories] = useState<UserStory[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [caption, setCaption] = useState('');
  const [uploading, setUploading] = useState(false);

  // Поля нового товара.
  const [productTitle, setProductTitle] = useState('');
  const [productPrice, setProductPrice] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [parentCategoryId, setParentCategoryId] = useState('');
  const [categories, setCategories] = useState<Category[]>([]);
  // Динамические параметры категории: площадь, этаж, марка и т.д.
  const [catFilters, setCatFilters] = useState<CategoryFilter[]>([]);
  const [filterValues, setFilterValues] = useState<FilterValues>({});

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [coverUploading, setCoverUploading] = useState(false);

  const [quota, setQuota] = useState<{ free_remaining: number; free_limit: number; price: number } | null>(null);
  const [extending, setExtending] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await getUserStories();
      setStories(data.filter((s) => s.user_id === user?.id));
    } catch { /* ignore */ }
    setLoading(false);
  }, [user]);

  useEffect(() => { load(); }, [load]);

  // Категории и квота нужны только когда открыта форма.
  useEffect(() => {
    if (!showForm) return;
    fetchCategories().then(setCategories).catch(() => {});
    fetchStoryQuota().then(setQuota).catch(() => {});
  }, [showForm]);

  const subcategoriesOfParent = categories.filter((c) => c.parent_id === parentCategoryId && c.is_active);
  const roots = categories.filter((c) => !c.parent_id && c.is_active);

  // Динамические параметры подгружаются при выборе категории: у квартир
  // это площадь/этаж, у авто — марка/пробег. Набор приходит из БД.
  useEffect(() => {
    if (!categoryId) {
      setCatFilters([]);
      setFilterValues({});
      return;
    }
    let cancelled = false;
    fetchCategoryFilters(categoryId)
      .then((r) => {
        if (cancelled) return;
        setCatFilters(r.filters ?? []);
        setFilterValues({});
      })
      .catch(() => {
        if (!cancelled) setCatFilters([]);
      });
    return () => { cancelled = true; };
  }, [categoryId]);

  function handleFile(file: File) {
    const isVideo = file.type.startsWith('video/') || ACCEPTED_VIDEO.includes(file.type);
    if (!isVideo) {
      toast.error('В шопс можно загрузить только видео');
      return;
    }
    if (file.size > VIDEO_MAX_MB * 1024 * 1024) {
      toast.error(`Видео слишком большое. Максимум ${VIDEO_MAX_MB} МБ`);
      return;
    }
    getVideoDuration(file)
      .then((dur) => {
        if (dur > VIDEO_MAX_SECONDS) {
          toast.error(`Видео слишком длинное. Максимум ${VIDEO_MAX_SECONDS} сек`);
          return;
        }
        const url = URL.createObjectURL(file);
        setPreviewUrl(url);
        setPendingFile(file);
      })
      .catch(() => toast.error('Не удалось прочитать видео'));
  }

  function validate(): boolean {
    if (productTitle.trim().length < 3) {
      toast.error('Название товара — минимум 3 символа');
      return false;
    }
    if (!productPrice || Number(productPrice) <= 0) {
      toast.error('Укажите цену товара');
      return false;
    }
    if (!categoryId) {
      toast.error('Выберите категорию товара');
      return false;
    }
    if (!pendingFile) {
      toast.error('Добавьте видео');
      return false;
    }
    return true;
  }

  async function confirmPublish() {
    if (!validate()) return;

    setUploading(true);
    try {
      // 1. Создаём товар (новое объявление)
      const listing = await createListing({
        title: productTitle.trim(),
        description: `Товар из шопса: ${caption.trim() || productTitle.trim()}`,
        price: Number(productPrice),
        category_id: categoryId,
        images: [],
        status: 'pending',
        is_shop_product: true,
        filters: filterValues,
      });

      // 2. Загружаем видео
      const url = await uploadFile(pendingFile!);

      let coverUrl: string | undefined;
      try {
        setCoverUploading(true);
        const coverFile = await extractVideoCover(pendingFile!);
        coverUrl = await uploadFile(coverFile);
      } catch { /* fallback: no cover */ }
      setCoverUploading(false);

      // 3. Создаём шопс с привязкой к новому товару
      const story = await createUserStory({
        media_url: url,
        media_type: 'video',
        caption: caption.trim(),
        size_mb: Math.round((pendingFile!.size / (1024 * 1024)) * 10) / 10,
        cover_image: coverUrl,
        listing_id: listing.id,
        city: localStorage.getItem('selected_city') || '',
      });

      setStories([story, ...stories]);
      resetForm();
      toast.success('Шопс опубликован');
      onStoryCreated?.();
    } catch (e) {
      toast.error(getErrorMessage(e, 'Ошибка публикации'));
    }
    setUploading(false);
  }

  function resetForm() {
    setCaption('');
    setProductTitle('');
    setProductPrice('');
    setCategoryId('');
    setParentCategoryId('');
    setShowForm(false);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setPendingFile(null);
  }

  function cancelPreview() {
    setShowForm(false);
    setCaption('');
    setProductTitle('');
    setProductPrice('');
    setCategoryId('');
    setParentCategoryId('');
    setCatFilters([]);
    setFilterValues({});
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setPendingFile(null);
  }

  async function remove(id: string) {
    try {
      await deleteUserStory(id);
      setStories(stories.filter((s) => s.id !== id));
      toast.success('Шопс удалён');
    } catch (e) {
      toast.error(getErrorMessage(e, 'Ошибка'));
    }
  }

  /**
   * Продлить шопс на 14 дней за 100 ₽.
   *
   * Новый срок берём из ответа сервера, а не прибавляем на клиенте:
   * точность до минуты тут не нужна, а рассинхрон с базой привёл бы к
   * двойному продлению.
   */
  async function extend(id: string) {
    setExtending(id);
    try {
      const r = await extendUserStory(id);
      setStories(stories.map((s) => (s.id === id ? r.story : s)));
      toast.success(
        r.charged > 0
          ? `Продлено на ${r.extended_days} дней. Списано ${formatPrice(r.charged)}`
          : `Продлено на ${r.extended_days} дней`,
      );
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось продлить'));
    } finally {
      setExtending(null);
    }
  }

  if (loading) return <div className="h-32 animate-pulse rounded-xl bg-[var(--low)]" />;

  return (
    <div className="card p-5">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="font-semibold text-[var(--text)]">Личные шопсы</h3>
        <button onClick={() => setShowForm((v) => !v)} className="btn-secondary">
          <Plus size={16} /> Новый шопс
        </button>
      </div>

      {showForm && (
        <div className="mb-4 rounded-xl border border-[var(--outline)] bg-[var(--low)] p-4">
          {/* Товар — создаём новый прямо здесь */}
          <div className="mb-3">
            <label className="label">Название товара</label>
            <input
              value={productTitle}
              onChange={(e) => setProductTitle(e.target.value)}
              className="input"
              placeholder="Например: Samsung Galaxy S27 Ultra"
              maxLength={100}
            />
          </div>

          <div className="mb-3 grid grid-cols-2 gap-3">
            <div>
              <label className="label">Цена, ₽</label>
              <input
                type="number"
                min={0}
                value={productPrice}
                onChange={(e) => setProductPrice(e.target.value)}
                className="input"
                placeholder="180000"
              />
            </div>
            <div>
              <label className="label">Категория</label>
              <select
                value={parentCategoryId}
                onChange={(e) => {
                  setParentCategoryId(e.target.value);
                  setCategoryId(e.target.value);
                }}
                className="input"
              >
                <option value="">Выберите категорию</option>
                {roots.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            {subcategoriesOfParent.length > 0 && (
              <div>
                <label className="label">Подкатегория</label>
                <select
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  className="input"
                >
                  <option value={parentCategoryId}>Без подкатегории</option>
                  {subcategoriesOfParent.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Параметры категории: площадь, этаж, марка — набор приходит из БД */}
          {catFilters.length > 0 && (
            <div className="mb-3">
              <label className="label">Параметры</label>
              <CategoryFilterFields
                filters={catFilters}
                values={filterValues}
                onChange={(key, value) => setFilterValues((prev) => ({ ...prev, [key]: value }))}
              />
            </div>
          )}

          {/* Видео — только оно, фото не принимаем */}
          <div className="mb-3">
            <label className="label">Видео</label>
            {previewUrl ? (
              <div className="mb-3 flex justify-center">
                <div className="relative h-48 w-28 overflow-hidden rounded-xl border border-[var(--outline)]">
                  <video src={previewUrl} autoPlay muted loop playsInline className="h-full w-full object-cover" />
                </div>
              </div>
            ) : (
              <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--outline)] px-3 py-4 text-sm text-[var(--muted)] transition-colors hover:border-[var(--primary)] hover:text-[var(--primary)]">
                <Film size={16} /> Выбрать видео
                <input
                  type="file"
                  accept="video/*,.mp4,.webm,.mov,.ogg"
                  className="hidden"
                  disabled={uploading}
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f); e.target.value = ''; }}
                />
              </label>
            )}
            <p className="mt-1.5 text-[11px] text-[var(--muted)]">До {VIDEO_MAX_SECONDS} сек, до {VIDEO_MAX_MB} МБ</p>
            <button
              type="button"
              onClick={() => navigate('/rules')}
              className="mt-1 text-[11px] text-[var(--muted)] underline decoration-dotted underline-offset-2 hover:text-[var(--primary)]"
            >
              Правила размещения и видео-шопсов
            </button>
          </div>

          <input
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            className="input mb-3"
            placeholder="Подпись к видео (необязательно)"
          />

          {quota && (
            <p className="mb-3 text-xs text-[var(--muted)]">
              {quota.free_remaining > 0
                ? `Бесплатно: осталось ${quota.free_remaining} из ${quota.free_limit} в месяц.`
                : `Бесплатные шопсы закончились — ${quota.price} ₽ за публикацию.`}
            </p>
          )}

          <div className="flex gap-2">
            <button onClick={cancelPreview} disabled={uploading} className="btn-secondary flex-1">Отмена</button>
            <button
              onClick={confirmPublish}
              disabled={uploading}
              className="btn-primary flex-1"
            >
              {uploading ? (coverUploading ? 'Создаю превью...' : 'Публикация...') : 'Опубликовать'}
            </button>
          </div>
        </div>
      )}

      {stories.length === 0 ? (
        <p className="py-6 text-center text-sm text-[var(--muted)]">У вас пока нет личных шопсов</p>
      ) : (
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-5">
          {stories.map((s) => (
            <div key={s.id} className="group relative">
              <div className="aspect-[3/4] overflow-hidden rounded-lg border border-[var(--outline)] bg-[var(--low)]">
                {s.cover_image ? (
                  <img src={s.cover_image} alt="" className="h-full w-full object-cover" />
                ) : (
                  <video src={s.media_url} muted playsInline preload="metadata" className="h-full w-full object-cover" />
                )}
              </div>
              <div className="mt-1 flex items-center justify-between text-xs text-[var(--muted)]">
                <span className="flex items-center gap-0.5"><Eye size={11} /> {s.views}</span>
                {daysLeft(s) !== null && (
                  <span
                    className={cn(
                      'flex items-center gap-0.5',
                      daysLeft(s)! <= 3 && 'font-semibold text-[var(--error)]',
                    )}
                  >
                    <Clock size={10} /> {daysLeft(s)} дн
                  </span>
                )}
              </div>

              {/* Продление видно только когда оно нужно: за 3 дня до
                  конца срока, когда сервер уже прислал напоминание. */}
              {(daysLeft(s) ?? 99) <= 3 && (
                <button
                  onClick={() => extend(s.id)}
                  disabled={extending === s.id}
                  className="mt-1.5 w-full rounded-lg bg-[var(--primary-container)] py-1.5 text-[11px] font-semibold text-[var(--on-container)] transition-colors hover:bg-[var(--container)] disabled:opacity-50"
                >
                  {extending === s.id ? 'Продлеваем…' : `Продлить ${formatPrice(SHOP_EXTEND_PRICE)}`}
                </button>
              )}

              <button
                onClick={() => remove(s.id)}
                className="absolute right-1 top-1 rounded-full bg-black/50 p-1 text-white opacity-0 transition-opacity group-hover:opacity-100"
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Получить длительность видео (сек). */
function getVideoDuration(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      resolve(video.duration || 0);
    };
    video.onerror = () => reject(new Error('video metadata error'));
    video.src = url;
  });
}

/**
 * Сколько дней осталось до исчезновения шопса.
 *
 * null, если срок не разобран: лучше не показать ничего, чем
 * «NaN дн». Отрицательное значение означает «просрочен» — сам обход
 * в index.js удалит шопс в течение часа.
 */
function daysLeft(s: UserStory): number | null {
  const ms = new Date(s.expires_at).getTime();
  if (!Number.isFinite(ms)) return null;
  return Math.ceil((ms - Date.now()) / 86_400_000);
}
