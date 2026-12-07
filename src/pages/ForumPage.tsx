import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  LockKeyhole,
  MessageCircle,
  MessagesSquare,
  Pin,
  Plus,
} from 'lucide-react';
import { AppLayout } from '@/components/AppLayout';
import { Breadcrumbs } from '@/components/Breadcrumbs';
import { Modal } from '@/components/Modal';
import { toast } from '@/components/Toast';
import { useAuth } from '@/lib/auth';
import {
  createForumTopic,
  fetchForumCategories,
  fetchForumMe,
  fetchForumTopics,
  moderateForumTopic,
} from '@/lib/api';
import { navigate, useRouter, withReturnUrl } from '@/lib/router';
import { useSEO } from '@/lib/seo';
import type {
  AccessInfo,
  Category,
  ForumCategory,
  ForumTopic,
  SiteSettings,
} from '@/lib/types';
import { cn } from '@/lib/utils';
import { categoryIcon } from '@/lib/categoryIcons';
import { safeExternalUrl } from '@/lib/url';

const PAGE_SIZE = 10;

interface ForumPageProps {
  settings: SiteSettings | null;
  categories: Category[];
  onSearch: (q: string, c: string) => void;
}

function formatRuDate(value?: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('ru-RU');
}

function resolveAvatarUrl(url?: string): string | null {
  if (!url) return null;
  // data: больше не принимаем: аватар из БД не должен быть вектором XSS.
  return safeExternalUrl(url, { allowRelative: true, allowHttp: true });
}

function Avatar({ name, src, size = 42 }: { name: string; src?: string; size?: number }) {
  const url = resolveAvatarUrl(src);
  return (
    <span
      className="ok-conv-avatar"
      style={{ width: size, height: size, fontSize: Math.max(11, Math.round(size / 2.7)) }}
      aria-hidden
    >
      {url ? <img src={url} alt="" /> : (name.trim()[0] ?? '?').toUpperCase()}
    </span>
  );
}

function hasModeratePermission(access: AccessInfo | null, isAdmin: boolean, isOperator: boolean): boolean {
  if (isAdmin || isOperator) return true;
  if (!access) return false;
  const allowed = (permissions: string[]) =>
    permissions.includes('*') || permissions.includes('forum.moderate');
  return allowed(access.permissions) || access.roles.some((role) => allowed(role.permissions));
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/** Публичный форум: категории, список тем, создание темы и модерация. */
export function ForumPage({ settings, categories, onSearch }: ForumPageProps) {
  const { user, isAdmin, isOperator } = useAuth();
  const { route } = useRouter();
  const categorySlug = route.query.get('category') ?? '';

  useSEO({ title: `Форум — ${settings?.site_name ?? 'Объявления'}` });

  const [forumCategories, setForumCategories] = useState<ForumCategory[]>([]);
  const [categoriesLoaded, setCategoriesLoaded] = useState(false);
  const [topics, setTopics] = useState<ForumTopic[]>([]);
  const [total, setTotal] = useState(0);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [access, setAccess] = useState<AccessInfo | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [formBusy, setFormBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [form, setForm] = useState({ categoryId: '', title: '', body: '' });

  const activeCategory = forumCategories.find((c) => c.slug === categorySlug) ?? null;
  const activeCategoryId = activeCategory?.id;
  const forumUserId = user?.id;
  const canModerate = hasModeratePermission(access, isAdmin, isOperator);

  useEffect(() => {
    let cancelled = false;
    fetchForumCategories()
      .then((list) => {
        if (cancelled) return;
        setForumCategories(list);
        setCategoriesLoaded(true);
      })
      .catch(() => {
        if (cancelled) return;
        setForumCategories([]);
        setCategoriesLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setPage(1);
  }, [categorySlug]);

  useEffect(() => {
    if (!forumUserId) {
      setAccess(null);
      return;
    }
    let cancelled = false;
    fetchForumMe()
      .then((info) => {
        if (!cancelled) setAccess(info);
      })
      .catch(() => {
        if (!cancelled) setAccess(null);
      });
    return () => {
      cancelled = true;
    };
  }, [forumUserId]);

  useEffect(() => {
    // Пока не загружены категории, slug нельзя сопоставить с id.
    if (categorySlug && !categoriesLoaded) return;
    if (categorySlug && !activeCategoryId) {
      setTopics([]);
      setTotal(0);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    fetchForumTopics({
      categoryId: activeCategoryId,
      page,
      limit: PAGE_SIZE,
    })
      .then((data) => {
        if (cancelled) return;
        setTopics(data.topics ?? []);
        setTotal(data.total ?? 0);
        setPageSize(data.limit || PAGE_SIZE);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setTopics([]);
        setTotal(0);
        setLoading(false);
        toast.error('Не удалось загрузить темы форума');
      });
    return () => {
      cancelled = true;
    };
  }, [categorySlug, categoriesLoaded, activeCategoryId, page]);

  const selectCategory = useCallback((slug: string) => {
    navigate(slug ? `/forum?category=${encodeURIComponent(slug)}` : '/forum');
  }, []);

  function openTopic(topic: ForumTopic) {
    navigate(`/forum/topic/${encodeURIComponent(topic.id)}`);
  }

  function openCreateModal() {
    setForm({
      categoryId: activeCategory?.id ?? forumCategories.find((c) => c.is_active)?.id ?? '',
      title: '',
      body: '',
    });
    setFormError('');
    setModalOpen(true);
  }

  async function handleCreateTopic(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = form.title.trim();
    const body = form.body.trim();

    if (!form.categoryId) {
      setFormError('Выберите категорию');
      return;
    }
    if (title.length < 3 || title.length > 200) {
      setFormError('Заголовок должен содержать от 3 до 200 символов');
      return;
    }
    if (body.length < 1 || body.length > 10000) {
      setFormError('Сообщение должно содержать от 1 до 10000 символов');
      return;
    }

    setFormBusy(true);
    setFormError('');
    try {
      const created = await createForumTopic({ categoryId: form.categoryId, title, body });
      setModalOpen(false);
      toast.success('Тема создана');
      navigate(`/forum/topic/${encodeURIComponent(created.id)}`);
    } catch (error) {
      toast.error(errorMessage(error, 'Не удалось создать тему'));
    } finally {
      setFormBusy(false);
    }
  }

  async function toggleFlag(topic: ForumTopic, flag: 'isPinned' | 'isClosed') {
    const current = flag === 'isPinned' ? topic.is_pinned : topic.is_closed;
    try {
      const updated = await moderateForumTopic(topic.id, { [flag]: !current });
      setTopics((prev) => prev.map((t) => (t.id === updated.id ? { ...t, ...updated } : t)));
      if (flag === 'isPinned') {
        toast.success(updated.is_pinned ? 'Тема закреплена' : 'Тема откреплена');
      } else {
        toast.success(updated.is_closed ? 'Тема закрыта' : 'Тема открыта');
      }
    } catch (error) {
      toast.error(errorMessage(error, 'Не удалось изменить тему'));
    }
  }

  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  return (
    <AppLayout settings={settings} categories={categories} onSearch={onSearch}>
      <Breadcrumbs items={[{ label: 'Форум' }]} />

      <div className="ok-page-head">
        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 13 }}>
            <span
              style={{
                width: 46,
                height: 46,
                flexShrink: 0,
                display: 'grid',
                placeItems: 'center',
                borderRadius: 14,
                background: 'var(--primary-container)',
                color: 'var(--on-container)',
              }}
            >
              <MessagesSquare size={22} />
            </span>
            <div style={{ minWidth: 0 }}>
              <p className="ok-eyebrow">Сообщество</p>
              <h1>Форум</h1>
            </div>
          </div>
          <p>Задавайте вопросы, делитесь опытом и обсуждайте темы с другими участниками.</p>
        </div>
        <div className="ok-toolbar">
          {user ? (
            <button type="button" className="btn btn-primary" onClick={openCreateModal}>
              <Plus size={18} /> Новая тема
            </button>
          ) : (
            <span className="ok-muted" style={{ fontSize: 13 }}>
              Войдите, чтобы создавать темы.{' '}
              <a href={`#${withReturnUrl('/forum')}`} className="text-[var(--primary)] hover:underline">
                Войти
              </a>
            </span>
          )}
        </div>
      </div>

      <div className="ok-tabs" role="tablist" aria-label="Категории форума">
        <button
          type="button"
          role="tab"
          aria-selected={!categorySlug}
          className={cn('ok-chip', !categorySlug && 'selected')}
          onClick={() => selectCategory('')}
        >
          Все темы
        </button>
        {forumCategories
          .filter((category) => category.is_active)
          .map((category) => (
            <button
              key={category.id}
              type="button"
              role="tab"
              aria-selected={categorySlug === category.slug}
              className={cn('ok-chip', categorySlug === category.slug && 'selected')}
              onClick={() => selectCategory(category.slug)}
              title={category.description ?? category.name}
            >
              {(() => {
                const Icon = categoryIcon(category.icon);
                return <Icon size={15} aria-hidden="true" />;
              })()}
              {category.name}
              <span className="ok-muted">· {category.topics_count}</span>
            </button>
          ))}
      </div>

      {categorySlug && categoriesLoaded && !activeCategory ? (
        <div className="ok-empty-state">
          <MessagesSquare size={42} />
          <h3>Категория не найдена</h3>
          <p>Возможно, она была удалена или изменила адрес.</p>
          <button type="button" className="btn btn-outline" onClick={() => selectCategory('')}>
            Показать все темы
          </button>
        </div>
      ) : loading ? (
        <div className="ok-panel" style={{ textAlign: 'center', padding: 48 }}>
          <span className="ok-spinner" />
          <p className="ok-muted" style={{ marginTop: 12, fontSize: 13 }}>Загрузка тем…</p>
        </div>
      ) : topics.length === 0 ? (
        <div className="ok-empty-state">
          <MessagesSquare size={42} />
          <h3>Тем пока нет</h3>
          <p>
            {user
              ? 'Станьте первым, кто начнёт обсуждение в этой категории.'
              : 'Здесь появятся темы участников сообщества.'}
          </p>
          {user && (
            <button type="button" className="btn btn-primary" onClick={openCreateModal}>
              <Plus size={17} /> Создать тему
            </button>
          )}
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 12, maxWidth: 960 }}>
          {topics.map((topic) => {
            const categoryName =
              topic.category?.name ??
              topic.category_name ??
              forumCategories.find((c) => c.id === topic.category_id)?.name ??
              'Без категории';
            const author = topic.author_name || 'Участник';
            const activity = formatRuDate(topic.last_post_at ?? topic.updated_at);

            return (
              <article key={topic.id} className="ok-panel" style={{ padding: 18 }}>
                <div className="ok-panel-head">
                  <Avatar name={author} src={topic.author_avatar} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 5 }}>
                      {topic.is_pinned && <span className="badge"><Pin size={11} /> Закреплено</span>}
                      {topic.is_closed && <span className="badge"><LockKeyhole size={11} /> Закрыта</span>}
                    </div>
                    <button
                      type="button"
                      onClick={() => openTopic(topic)}
                      style={{
                        border: 0,
                        background: 'none',
                        padding: 0,
                        textAlign: 'left',
                        color: 'var(--text)',
                        fontSize: 16,
                        fontWeight: 700,
                        lineHeight: 1.35,
                        overflowWrap: 'anywhere',
                      }}
                    >
                      {topic.title}
                    </button>
                    <div
                      className="ok-muted"
                      style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px', marginTop: 8, fontSize: 12 }}
                    >
                      <span>{author}</span>
                      <span>{categoryName}</span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <MessageCircle size={13} /> {topic.posts_count ?? 0}
                      </span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <Eye size={13} /> {topic.views}
                      </span>
                      {activity && <span>{activity}</span>}
                    </div>
                  </div>
                </div>

                {canModerate && (
                  <div className="ok-panel-chips">
                    <button
                      type="button"
                      className={cn('ok-chip', topic.is_pinned && 'selected')}
                      onClick={() => toggleFlag(topic, 'isPinned')}
                    >
                      <Pin size={13} /> {topic.is_pinned ? 'Открепить' : 'Закрепить'}
                    </button>
                    <button
                      type="button"
                      className={cn('ok-chip', topic.is_closed && 'selected')}
                      onClick={() => toggleFlag(topic, 'isClosed')}
                    >
                      <LockKeyhole size={13} /> {topic.is_closed ? 'Открыть' : 'Закрыть'}
                    </button>
                  </div>
                )}
              </article>
            );
          })}

          <div className="ok-form-actions" style={{ justifyContent: 'center' }}>
            <button
              type="button"
              className="btn btn-outline"
              disabled={page <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ArrowLeft size={16} /> Назад
            </button>
            <span className="ok-muted" style={{ alignSelf: 'center', fontSize: 13 }}>
              Страница {page} из {pageCount}
            </span>
            <button
              type="button"
              className="btn btn-outline"
              disabled={page >= pageCount || loading}
              onClick={() => setPage((p) => p + 1)}
            >
              Далее <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Новая тема" size="lg">
        <form
          onSubmit={handleCreateTopic}
          style={{ background: 'var(--card)', color: 'var(--text)', borderRadius: 14, padding: 18 }}
        >
          <label className="ok-field">
            Категория
            <select
              value={form.categoryId}
              onChange={(e) => setForm((prev) => ({ ...prev, categoryId: e.target.value }))}
              disabled={formBusy}
            >
              <option value="">Выберите категорию</option>
              {forumCategories
                .filter((c) => c.is_active)
                .map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
            </select>
          </label>
          <label className="ok-field">
            Заголовок
            <input
              type="text"
              value={form.title}
              onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
              placeholder="О чём хотите поговорить?"
              maxLength={200}
              disabled={formBusy}
            />
          </label>
          <label className="ok-field">
            Сообщение
            <textarea
              value={form.body}
              onChange={(e) => setForm((prev) => ({ ...prev, body: e.target.value }))}
              placeholder="Напишите подробности вашего вопроса…"
              rows={6}
              maxLength={10000}
              disabled={formBusy}
            />
          </label>
          <p className="ok-muted" style={{ fontSize: 12, marginTop: -8 }}>
            От {form.title.trim().length}/3 до 200 символов в заголовке, {form.body.trim().length} из 10000 в сообщении.
          </p>
          {formError && (
            <p style={{ color: 'var(--error)', fontSize: 13, marginTop: 10 }}>{formError}</p>
          )}
          <div className="ok-form-actions">
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setModalOpen(false)}
              disabled={formBusy}
            >
              Отмена
            </button>
            <button type="submit" className="btn btn-primary" disabled={formBusy}>
              {formBusy ? <span className="ok-spinner" /> : <><Plus size={17} /> Опубликовать</>}
            </button>
          </div>
        </form>
      </Modal>
    </AppLayout>
  );
}
