import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Check,
  Eye,
  LockKeyhole,
  MessageCircle,
  MessagesSquare,
  Pencil,
  Pin,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { AppLayout } from '@/components/AppLayout';
import { Breadcrumbs } from '@/components/Breadcrumbs';
import { toast } from '@/components/Toast';
import { useAuth } from '@/lib/auth';
import {
  createForumPost,
  deleteForumPost,
  fetchForumMe,
  fetchForumTopic,
  moderateForumTopic,
  updateForumPost,
} from '@/lib/api';
import { getApiUrl } from '@/lib/http';
import { navigate, withReturnUrl } from '@/lib/router';
import { useSEO } from '@/lib/seo';
import type {
  AccessInfo,
  Category,
  ForumPost,
  ForumTopic,
  SiteSettings,
} from '@/lib/types';
import { cn } from '@/lib/utils';

interface ForumTopicPageProps {
  settings: SiteSettings | null;
  categories: Category[];
  onSearch: (q: string, c: string) => void;
  topicId: string;
}

function formatRuDate(value?: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('ru-RU');
}

function resolveAvatarUrl(url?: string): string | null {
  if (!url) return null;
  if (/^https?:\/\//.test(url) || url.startsWith('data:')) return url;
  const base = getApiUrl().replace(/\/api$/, '');
  return `${base}${url.startsWith('/') ? url : `/${url}`}`;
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

/** Страница темы форума: сообщения, ответы и модерация. */
export function ForumTopicPage({ settings, categories, onSearch, topicId }: ForumTopicPageProps) {
  const { user, isAdmin, isOperator } = useAuth();

  const [topic, setTopic] = useState<ForumTopic | null>(null);
  const [posts, setPosts] = useState<ForumPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [access, setAccess] = useState<AccessInfo | null>(null);
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBody, setEditBody] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  useSEO({ title: `Тема форума — ${settings?.site_name ?? 'Объявления'}` });

  const canModerate = hasModeratePermission(access, isAdmin, isOperator);
  const topicUserId = user?.id;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setReply('');
    fetchForumTopic(topicId)
      .then((data) => {
        if (cancelled) return;
        setTopic(data.topic ?? null);
        setPosts(data.posts ?? []);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setTopic(null);
        setPosts([]);
        setLoading(false);
        toast.error('Не удалось загрузить тему');
      });
    return () => {
      cancelled = true;
    };
  }, [topicId]);

  useEffect(() => {
    if (!topicUserId) {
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
  }, [topicUserId]);

  async function toggleFlag(flag: 'isPinned' | 'isClosed') {
    if (!topic) return;
    const current = flag === 'isPinned' ? topic.is_pinned : topic.is_closed;
    try {
      const updated = await moderateForumTopic(topic.id, { [flag]: !current });
      setTopic(updated);
      if (flag === 'isPinned') {
        toast.success(updated.is_pinned ? 'Тема закреплена' : 'Тема откреплена');
      } else {
        toast.success(updated.is_closed ? 'Тема закрыта' : 'Тема открыта');
      }
    } catch (error) {
      toast.error(errorMessage(error, 'Не удалось изменить тему'));
    }
  }

  async function handleDeletePost(post: ForumPost) {
    if (post.is_first) return;
    setDeletingId(post.id);
    try {
      await deleteForumPost(post.id);
      setPosts((prev) => prev.filter((p) => p.id !== post.id));
      setTopic((prev) =>
        prev ? { ...prev, posts_count: Math.max(0, (prev.posts_count ?? 1) - 1) } : prev
      );
      toast.success('Ответ удалён');
    } catch (error) {
      toast.error(errorMessage(error, 'Не удалось удалить ответ'));
    } finally {
      setDeletingId(null);
    }
  }

  function startEdit(post: ForumPost) {
    setEditingId(post.id);
    setEditBody(post.body);
  }

  function cancelEdit() {
    setEditingId(null);
    setEditBody('');
  }

  async function saveEdit(post: ForumPost) {
    const body = editBody.trim();
    if (body.length < 1 || body.length > 10000) {
      toast.error('Ответ должен содержать от 1 до 10000 символов');
      return;
    }
    setSavingEdit(true);
    try {
      const updated = await updateForumPost(post.id, body);
      setPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, ...updated } : p)));
      cancelEdit();
      toast.success('Ответ обновлён');
    } catch (error) {
      toast.error(errorMessage(error, 'Не удалось обновить ответ'));
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = reply.trim();
    if (body.length < 1 || body.length > 10000) {
      toast.error('Ответ должен содержать от 1 до 10000 символов');
      return;
    }

    setSending(true);
    try {
      const created = await createForumPost(topicId, body);
      // Не перезагружаем тему целиком: GET /topics/:id увеличивает views.
      setPosts((prev) => [
        ...prev,
        {
          ...created,
          author_name: user?.name ?? 'Участник',
          author_avatar: user?.business_logo ?? undefined,
        },
      ]);
      setTopic((prev) =>
        prev ? { ...prev, posts_count: (prev.posts_count ?? posts.length) + 1 } : prev
      );
      setReply('');
      toast.success('Ответ опубликован');
    } catch (error) {
      toast.error(errorMessage(error, 'Не удалось отправить ответ'));
    } finally {
      setSending(false);
    }
  }

  return (
    <AppLayout settings={settings} categories={categories} onSearch={onSearch}>
      <Breadcrumbs
        items={[
          { label: 'Форум', path: '/forum' },
          { label: topic?.title ?? 'Тема' },
        ]}
      />

      <button
        type="button"
        onClick={() => navigate('/forum')}
        className="ok-chip"
        style={{ marginBottom: 14 }}
      >
        <ArrowLeft size={14} /> К форуму
      </button>

      {loading ? (
        <div className="ok-panel" style={{ textAlign: 'center', padding: 48 }}>
          <span className="ok-spinner" />
          <p className="ok-muted" style={{ marginTop: 12, fontSize: 13 }}>Загрузка темы…</p>
        </div>
      ) : !topic ? (
        <div className="ok-empty-state">
          <MessagesSquare size={42} />
          <h3>Тема не найдена</h3>
          <p>Возможно, она была удалена или у вас нет доступа к ней.</p>
          <button type="button" className="btn btn-primary" onClick={() => navigate('/forum')}>
            Вернуться на форум
          </button>
        </div>
      ) : (
        <>
          <section className="ok-panel" style={{ marginBottom: 18 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
              {topic.is_pinned && <span className="badge"><Pin size={11} /> Закреплено</span>}
              {topic.is_closed && <span className="badge"><LockKeyhole size={11} /> Закрыта</span>}
              {topic.category?.name && <span className="badge">{topic.category.name}</span>}
            </div>
            <h1 style={{ fontSize: 26, lineHeight: 1.25, overflowWrap: 'anywhere', margin: 0 }}>
              {topic.title}
            </h1>
            <div
              className="ok-muted"
              style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px', marginTop: 14, fontSize: 13 }}
            >
              <span>{topic.author_name || 'Участник'}</span>
              {formatRuDate(topic.created_at) && <span>{formatRuDate(topic.created_at)}</span>}
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <MessageCircle size={14} /> {posts.length}
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Eye size={14} /> {topic.views}
              </span>
            </div>

            {canModerate && (
              <div className="ok-panel-chips">
                <button
                  type="button"
                  className={cn('ok-chip', topic.is_pinned && 'selected')}
                  onClick={() => toggleFlag('isPinned')}
                >
                  <Pin size={13} /> {topic.is_pinned ? 'Открепить' : 'Закрепить'}
                </button>
                <button
                  type="button"
                  className={cn('ok-chip', topic.is_closed && 'selected')}
                  onClick={() => toggleFlag('isClosed')}
                >
                  <LockKeyhole size={13} /> {topic.is_closed ? 'Открыть' : 'Закрыть'}
                </button>
              </div>
            )}
          </section>

          <div style={{ display: 'grid', gap: 12, maxWidth: 960 }}>
            {posts.map((post, index) => {
              const author = post.author_name || 'Участник';
              const date = formatRuDate(post.created_at);
              return (
                <article key={post.id} className="ok-panel" style={{ padding: 18 }}>
                  <div className="ok-panel-head">
                    <Avatar name={author} src={post.author_avatar} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                        <strong style={{ fontSize: 14 }}>{author}</strong>
                        {post.is_first && <span className="badge">Автор темы</span>}
                      </div>
                      {date && <div className="ok-muted" style={{ fontSize: 12, marginTop: 4 }}>{date}</div>}
                    </div>
                    {!post.is_first && index > 0 && (
                      <div style={{ display: 'flex', gap: 6 }}>
                        {user?.id === post.author_id && (
                          <button
                            type="button"
                            className="btn btn-outline"
                            style={{ minHeight: 34, padding: '6px 10px' }}
                            onClick={() => startEdit(post)}
                            disabled={editingId === post.id}
                            title="Редактировать ответ"
                            aria-label="Редактировать ответ"
                          >
                            <Pencil size={15} />
                          </button>
                        )}
                        {(canModerate || user?.id === post.author_id) && (
                          <button
                            type="button"
                            className="btn btn-outline"
                            style={{ minHeight: 34, padding: '6px 10px' }}
                            onClick={() => handleDeletePost(post)}
                            disabled={deletingId === post.id}
                            title="Удалить ответ"
                            aria-label="Удалить ответ"
                          >
                            <Trash2 size={15} />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  {editingId === post.id ? (
                    <div style={{ marginTop: 14 }}>
                      <label className="ok-field">
                        Редактирование ответа
                        <textarea
                          value={editBody}
                          onChange={(e) => setEditBody(e.target.value)}
                          rows={5}
                          maxLength={10000}
                          disabled={savingEdit}
                          style={{ whiteSpace: 'pre-wrap' }}
                        />
                      </label>
                      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => saveEdit(post)}
                          disabled={savingEdit}
                        >
                          <Check size={15} /> Сохранить
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline"
                          onClick={cancelEdit}
                          disabled={savingEdit}
                        >
                          <X size={15} /> Отмена
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div
                      style={{
                        whiteSpace: 'pre-wrap',
                        overflowWrap: 'anywhere',
                        lineHeight: 1.6,
                        fontSize: 14,
                        marginTop: 14,
                      }}
                    >
                      {post.body}
                    </div>
                  )}
                </article>
              );
            })}
          </div>

          <section className="ok-panel" style={{ marginTop: 18, maxWidth: 960 }}>
            <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 18, marginBottom: 16 }}>
              <MessageCircle size={18} /> Ответить в теме
            </h2>
            {user ? (
              <form onSubmit={handleReply}>
                <label className="ok-field">
                  Ваш ответ
                  <textarea
                    value={reply}
                    onChange={(e) => setReply(e.target.value)}
                    placeholder="Напишите ответ…"
                    rows={5}
                    maxLength={10000}
                    disabled={sending}
                    style={{ whiteSpace: 'pre-wrap' }}
                  />
                </label>
                <div className="ok-form-actions">
                  <button type="submit" className="btn btn-primary" disabled={sending || !reply.trim()}>
                    {sending ? <span className="ok-spinner" /> : <><Send size={16} /> Отправить</>}
                  </button>
                </div>
              </form>
            ) : (
              <p className="ok-muted" style={{ fontSize: 14 }}>
                Войдите, чтобы отвечать в теме.{' '}
                <a href={withReturnUrl(`/forum/topic/${encodeURIComponent(topicId)}`)} className="text-[var(--primary)] hover:underline">
                  Войти
                </a>
              </p>
            )}
          </section>
        </>
      )}
    </AppLayout>
  );
}
