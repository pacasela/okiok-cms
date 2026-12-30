
import { getErrorMessage } from '@/lib/utils';
import { useEffect, useState, useCallback } from 'react';
import { Star, Flag, MessageSquare, Pencil, Trash2 } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { toast } from '@/components/Toast';
import { Modal } from '@/components/Modal';
import {
  getReviews, getRatingAggregate, createReview, respondToReview, complainReview,
  updateReview, deleteReview, deleteReviewResponse,
} from '@/lib/api';
import type { Review, RatingAggregate, SiteSettings, Category } from '@/lib/types';
import { cn, formatDate } from '@/lib/utils';
import { AppLayout } from '@/components/AppLayout';

/**
 * ReviewsSection — универсальный блок отзывов для пользователя / компании / товара.
 * Рейтинг (агрегат 1–5), список отзывов, создание отзыва, ответ (для компании),
 * жалоба на отзыв.
 */
export function ReviewsSection({
  targetType,
  targetId,
  canRespond,
}: {
  targetType: 'user' | 'company' | 'listing';
  targetId: string;
  /** Может ли текущий пользователь отвечать на отзывы (владелец/модератор компании). */
  canRespond?: boolean;
}) {
  const { user, isAdmin } = useAuth();
  const [reviews, setReviews] = useState<Review[]>([]);
  const [aggregate, setAggregate] = useState<RatingAggregate | null>(null);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [title, setTitle] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [responseFor, setResponseFor] = useState<Review | null>(null);
  const [responseText, setResponseText] = useState('');
  const [complainFor, setComplainFor] = useState<Review | null>(null);
  const [complaintReason, setComplaintReason] = useState('');
  const [complaintComment, setComplaintComment] = useState('');
  const [editFor, setEditFor] = useState<Review | null>(null);
  const [editRating, setEditRating] = useState(5);
  const [editTitle, setEditTitle] = useState('');
  const [editComment, setEditComment] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [deleteFor, setDeleteFor] = useState<Review | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    try {
      const [revs, agg] = await Promise.all([
        getReviews(targetType, targetId),
        getRatingAggregate(targetType, targetId),
      ]);
      setReviews(revs);
      setAggregate(agg);
    } catch {
      // ignore
    }
    setLoading(false);
  }, [targetType, targetId]);

  useEffect(() => { load(); }, [load]);

  const dist = aggregate
    ? [
        { star: 5, count: aggregate.dist_5 ?? 0 },
        { star: 4, count: aggregate.dist_4 ?? 0 },
        { star: 3, count: aggregate.dist_3 ?? 0 },
        { star: 2, count: aggregate.dist_2 ?? 0 },
        { star: 1, count: aggregate.dist_1 ?? 0 },
      ]
    : [];

  const avg = aggregate?.average ?? 0;
  const total = aggregate?.count ?? reviews.length;

  async function submitReview() {
    if (!user) { toast.error('Войдите, чтобы оставить отзыв'); return; }
    setSubmitting(true);
    try {
      await createReview({
        target_type: targetType,
        target_id: targetId,
        rating,
        comment: comment.trim(),
        title: title.trim() || undefined,
      });
      toast.success('Отзыв опубликован');
      setShowForm(false);
      setRating(5); setComment(''); setTitle('');
      load();
    } catch (e) {
      toast.error(getErrorMessage(e, 'Ошибка'));
    }
    setSubmitting(false);
  }

  async function submitResponse() {
    if (!responseFor) return;
    try {
      await respondToReview(responseFor.id, responseText.trim());
      toast.success('Ответ опубликован');
      setResponseFor(null); setResponseText('');
      load();
    } catch (e) {
      toast.error(getErrorMessage(e, 'Ошибка'));
    }
  }

  async function handleDeleteResponse(review: Review) {
    if (!window.confirm('Удалить ответ компании на этот отзыв?')) return;
    try {
      await deleteReviewResponse(review.id);
      toast.success('Ответ удалён');
      load();
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось удалить ответ'));
    }
  }

  async function submitComplaint() {
    if (!complainFor) return;
    if (!complaintReason.trim()) { toast.error('Укажите причину жалобы'); return; }
    try {
      await complainReview(complainFor.id, complaintReason.trim(), complaintComment.trim() || undefined);
      toast.success('Жалоба отправлена на модерацию');
      setComplainFor(null); setComplaintReason(''); setComplaintComment('');
    } catch (e) {
      toast.error(getErrorMessage(e, 'Ошибка'));
    }
  }

  function openEdit(review: Review) {
    setEditFor(review);
    setEditRating(review.rating);
    setEditTitle(review.title ?? '');
    setEditComment(review.comment ?? '');
  }

  async function submitEdit() {
    if (!editFor) return;
    setSavingEdit(true);
    try {
      await updateReview(editFor.id, {
        rating: editRating,
        title: editTitle.trim(),
        comment: editComment.trim(),
      });
      toast.success('Отзыв обновлён');
      setEditFor(null);
      load();
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось обновить отзыв'));
    } finally {
      setSavingEdit(false);
    }
  }

  async function confirmDelete() {
    if (!deleteFor) return;
    setDeleting(true);
    try {
      await deleteReview(deleteFor.id);
      toast.success('Отзыв удалён');
      setDeleteFor(null);
      load();
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось удалить отзыв'));
    } finally {
      setDeleting(false);
    }
  }

  const targetLabel = targetType === 'user' ? 'о пользователе' : targetType === 'company' ? 'о компании' : 'о товаре';

  return (
    <div className="card p-5">
      <h3 className="mb-4 font-display text-lg text-[color:var(--text)]">Отзывы {targetLabel}</h3>

      {/* Рейтинг */}
      <div className="mb-5 flex flex-wrap items-center gap-5">
        <div className="text-center">
          <p className="font-display text-4xl font-bold text-gold-400">{Number(avg).toFixed(1)}</p>
          <div className="mt-1 flex gap-0.5">
            {[1, 2, 3, 4, 5].map((s) => (
              <Star key={s} size={16} className={cn('fill-gold-400 text-gold-400', s > Math.round(avg) && 'opacity-30')} />
            ))}
          </div>
          <p className="mt-1 text-xs text-[color:var(--muted)]">{total} отзывов</p>
        </div>

        {total > 0 && (
          <div className="min-w-[180px] flex-1 space-y-1">
            {dist.map((d) => (
              <div key={d.star} className="flex items-center gap-2 text-xs">
                <span className="w-8 shrink-0 text-[color:var(--muted)]">{d.star} ★</span>
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[color:var(--container)]">
                  <div
                    className="h-full rounded-full bg-gold-400"
                    style={{ width: `${total ? (d.count / total) * 100 : 0}%` }}
                  />
                </div>
                <span className="w-6 shrink-0 text-right text-[color:var(--muted)]">{d.count}</span>
              </div>
            ))}
          </div>
        )}

        {user && (
          <button onClick={() => setShowForm((v) => !v)} className="btn-secondary shrink-0">
            <Star size={16} /> Оставить отзыв
          </button>
        )}
      </div>

      {/* Форма */}
      {showForm && (
        <div className="mb-5 rounded-xl border border-[color:var(--outline)] bg-[color:var(--low)] p-4">
          <div className="mb-3 flex gap-1">
            {[1, 2, 3, 4, 5].map((s) => (
              <button key={s} type="button" onClick={() => setRating(s)} aria-label={`Оценка ${s}`}>
                <Star size={26} className={cn('transition-colors', s <= rating ? 'fill-gold-400 text-gold-400' : 'text-[color:var(--outline)]')} />
              </button>
            ))}
          </div>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Заголовок отзыва (необязательно)"
            className="input mb-2"
          />
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Расскажите о вашем опыте..."
            rows={3}
            className="input mb-3 resize-none"
          />
          <div className="flex gap-2">
            <button onClick={() => setShowForm(false)} className="btn-secondary flex-1">Отмена</button>
            <button onClick={submitReview} disabled={submitting} className="btn-primary flex-1">
              {submitting ? 'Отправка...' : 'Опубликовать'}
            </button>
          </div>
        </div>
      )}

      {/* Список отзывов */}
      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => <div key={i} className="h-20 animate-pulse rounded-xl bg-[color:var(--low)]" />)}
        </div>
      ) : reviews.length === 0 ? (
        <div className="py-8 text-center text-sm text-[color:var(--muted)]">Пока нет отзывов</div>
      ) : (
        <div className="space-y-3">
          {reviews.map((r) => (
            <div key={r.id} className="rounded-xl border border-[color:var(--outline)] bg-[color:var(--low)] p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="flex h-8 w-8 items-center justify-center rounded-full bg-gold-500/15 text-sm font-bold text-[color:var(--primary)]">
                    {r.reviewer_name?.[0] ?? '?'}
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-[color:var(--text)]">{r.reviewer_name ?? 'Пользователь'}</p>
                    <p className="text-xs text-[color:var(--muted)]">{formatDate(r.created_at)}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex gap-0.5">
                    {[1, 2, 3, 4, 5].map((s) => (
                      <Star key={s} size={14} className={cn('fill-gold-400 text-gold-400', s > r.rating && 'opacity-25')} />
                    ))}
                  </div>
                  {user && user.id === r.reviewer_id && (
                    <button
                      onClick={() => openEdit(r)}
                      className="text-[color:var(--muted)] transition-colors hover:text-gold-400"
                      title="Редактировать отзыв"
                      aria-label="Редактировать отзыв"
                    >
                      <Pencil size={14} />
                    </button>
                  )}
                  {user && (user.id === r.reviewer_id || isAdmin) && (
                    <button
                      onClick={() => setDeleteFor(r)}
                      className="text-[color:var(--muted)] transition-colors hover:text-[color:var(--error)]"
                      title="Удалить отзыв"
                      aria-label="Удалить отзыв"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                  {user && user.id !== r.reviewer_id && (
                    <button
                      onClick={() => setComplainFor(r)}
                      className="text-[color:var(--muted)] transition-colors hover:text-[color:var(--error)]"
                      title="Пожаловаться на отзыв"
                    >
                      <Flag size={14} />
                    </button>
                  )}
                </div>
              </div>
              {r.title && <p className="mt-2 font-semibold text-[color:var(--text)]">{r.title}</p>}
              {r.comment && <p className="mt-1 whitespace-pre-wrap text-sm text-[color:var(--muted)]">{r.comment}</p>}

              {/* Ответ компании */}
              {r.response ? (
                <div className="mt-3 rounded-lg border-l-2 border-gold-400/50 bg-[color:var(--low)] p-3">
                  <p className="flex items-center gap-1 text-xs font-semibold text-gold-400">
                    <MessageSquare size={12} /> Ответ компании
                  </p>
                  <p className="mt-1 text-sm text-[color:var(--muted)]">{r.response}</p>
                  {r.responded_at && (
                    <p className="mt-1 text-[10px] text-[color:var(--muted)]">{formatDate(r.responded_at)}</p>
                  )}
                  {(canRespond || isAdmin) && (
                    <div className="mt-2 flex gap-4 text-xs">
                      <button
                        onClick={() => { setResponseFor(r); setResponseText(r.response ?? ''); }}
                        className="text-gold-400 hover:underline"
                      >
                        Редактировать
                      </button>
                      <button
                        onClick={() => handleDeleteResponse(r)}
                        className="text-[color:var(--error)] hover:underline"
                      >
                        Удалить
                      </button>
                    </div>
                  )}
                </div>
              ) : canRespond && (
                <button onClick={() => { setResponseFor(r); setResponseText(''); }} className="mt-2 text-xs text-gold-400 hover:underline">
                  Ответить
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Ответ компании */}
      <Modal open={!!responseFor} onClose={() => setResponseFor(null)} title={responseFor?.response ? 'Редактировать ответ' : 'Ответить на отзыв'} size="sm">
        <textarea
          value={responseText}
          onChange={(e) => setResponseText(e.target.value)}
          rows={3}
          className="input mb-3 resize-none"
          placeholder="Текст ответа..."
        />
        <div className="flex gap-2">
          <button onClick={() => setResponseFor(null)} className="btn-secondary flex-1">Отмена</button>
          <button onClick={submitResponse} className="btn-primary flex-1">Опубликовать</button>
        </div>
      </Modal>

      {/* Жалоба */}
      <Modal open={!!complainFor} onClose={() => setComplainFor(null)} title="Пожаловаться на отзыв" size="sm">
        <label className="label">Причина *</label>
        <select value={complaintReason} onChange={(e) => setComplaintReason(e.target.value)} className="input mb-3">
          <option value="">Выберите причину...</option>
          <option value="spam">Спам</option>
          <option value="abuse">Оскорбления</option>
          <option value="fake">Ложная информация</option>
          <option value="other">Другое</option>
        </select>
        <label className="label">Комментарий</label>
        <textarea
          value={complaintComment}
          onChange={(e) => setComplaintComment(e.target.value)}
          rows={3}
          className="input mb-3 resize-none"
          placeholder="Подробности..."
        />
        <div className="flex gap-2">
          <button onClick={() => setComplainFor(null)} className="btn-secondary flex-1">Отмена</button>
          <button onClick={submitComplaint} className="btn-primary flex-1">Отправить жалобу</button>
        </div>
      </Modal>

      {/* Редактирование своего отзыва */}
      <Modal open={!!editFor} onClose={() => setEditFor(null)} title="Редактировать отзыв" size="sm">
        <label className="label">Оценка</label>
        <select
          value={editRating}
          onChange={(e) => setEditRating(Number(e.target.value))}
          className="input mb-3"
        >
          {[5, 4, 3, 2, 1].map((n) => (
            <option key={n} value={n}>{n} из 5</option>
          ))}
        </select>
        <label className="label">Заголовок</label>
        <input
          value={editTitle}
          onChange={(e) => setEditTitle(e.target.value)}
          maxLength={200}
          className="input mb-3"
          placeholder="Коротко о впечатлении"
        />
        <label className="label">Комментарий</label>
        <textarea
          value={editComment}
          onChange={(e) => setEditComment(e.target.value)}
          rows={4}
          maxLength={5000}
          className="input mb-3 resize-none"
          placeholder="Подробности..."
        />
        <div className="flex gap-2">
          <button onClick={() => setEditFor(null)} className="btn-secondary flex-1" disabled={savingEdit}>Отмена</button>
          <button onClick={submitEdit} className="btn-primary flex-1" disabled={savingEdit}>
            {savingEdit ? 'Сохранение…' : 'Сохранить'}
          </button>
        </div>
      </Modal>

      {/* Удаление отзыва */}
      <Modal open={!!deleteFor} onClose={() => setDeleteFor(null)} title="Удалить отзыв?" size="sm">
        <p className="mb-4 text-sm text-[color:var(--muted)]">
          Отзыв исчезнет из публичного списка и перестанет влиять на рейтинг. Действие необратимо.
        </p>
        <div className="flex gap-2">
          <button onClick={() => setDeleteFor(null)} className="btn-secondary flex-1" disabled={deleting}>Отмена</button>
          <button onClick={confirmDelete} className="btn-primary flex-1" disabled={deleting}>
            {deleting ? 'Удаление…' : 'Удалить'}
          </button>
        </div>
      </Modal>
    </div>
  );
}

// ===================== Admin: Отзывы =====================
export function AdminReviewsPanel({
  settings, categories, onSearch,
}: {
  settings: SiteSettings | null;
  categories: Category[];
  onSearch: (q: string, c: string) => void;
}) {
  const [reviews, setReviews] = useState<Review[]>([]);
  const [typeFilter, setTypeFilter] = useState<'all' | 'user' | 'company' | 'listing'>('all');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const { getAdminReviews } = await import('@/lib/api');
      const data = await getAdminReviews({ type: typeFilter === 'all' ? undefined : typeFilter, limit: 200 });
      setReviews(data);
    } catch { /* ignore */ }
    setLoading(false);
  }, [typeFilter]);

  useEffect(() => { load(); }, [load]);

  return (
    <AppLayout settings={settings} categories={categories} onSearch={onSearch}>
      <div className="mx-auto max-w-5xl px-4 py-6">
        <h2 className="mb-4 text-lg font-bold text-cream-50">Отзывы</h2>
        <div className="mb-4 flex flex-wrap gap-2">
          {(['all', 'user', 'company', 'listing'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTypeFilter(t)}
              className={cn(
                'rounded-lg px-3 py-1.5 text-sm font-medium',
                typeFilter === t ? 'bg-gold-500/20 text-gold-400' : 'bg-ink-800/60 text-cream-100/80 hover:bg-ink-800'
              )}
            >
              {t === 'all' ? 'Все' : t === 'user' ? 'Пользователи' : t === 'company' ? 'Компании' : 'Товары'}
            </button>
          ))}
        </div>
        {loading ? (
          <div className="space-y-3">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-16 animate-pulse rounded-xl bg-ink-800/60" />)}</div>
        ) : reviews.length === 0 ? (
          <div className="card py-12 text-center text-cream-100/70">Нет отзывов</div>
        ) : (
          <div className="space-y-3">
            {reviews.map((r) => (
              <div key={r.id} className="card p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Star size={14} className="fill-gold-400 text-gold-400" />
                    <span className="text-sm font-semibold text-cream-50">{r.reviewer_name ?? '—'}</span>
                    <span className="text-xs text-cream-100/60">{r.target_user_id ? 'Пользователь' : r.company_id ? 'Компания' : 'Товар'}</span>
                  </div>
                  <span className={cn('badge', r.status === 'visible' ? 'bg-emerald-500/15 text-emerald-400' : 'bg-coral-500/15 text-coral-400')}>
                    {r.status}
                  </span>
                </div>
                {r.title && <p className="mt-2 text-sm font-semibold text-cream-50">{r.title}</p>}
                <p className="mt-1 text-sm text-cream-100/80">{r.comment || 'Без текста'}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </AppLayout>
  );
}