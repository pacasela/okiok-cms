
import { getErrorMessage } from '@/lib/utils';
import { useCallback, useEffect, useState } from 'react';
import {
  MessagesSquare,
  MessageCircle,
  Eye,
  Pin,
  PinOff,
  Lock,
  Unlock,
  Trash2,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
} from 'lucide-react';
import { toast } from '@/components/Toast';
import {
  fetchForumCategories,
  fetchForumTopics,
  fetchForumTopic,
  moderateForumTopic,
  deleteForumPost,
} from '@/lib/api';
import type { ForumCategory, ForumPost, ForumTopic } from '@/lib/types';
import { formatDate } from '@/lib/utils';

const PAGE_SIZE = 10;

/** Модерация тем форума: фильтр по категории, закрепление/закрытие, просмотр и удаление ответов. */
export function AdminForum() {
  const [categories, setCategories] = useState<ForumCategory[]>([]);
  const [topics, setTopics] = useState<ForumTopic[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [categoryId, setCategoryId] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyTopicId, setBusyTopicId] = useState<string | null>(null);

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [posts, setPosts] = useState<ForumPost[]>([]);
  const [postsLoading, setPostsLoading] = useState(false);
  const [busyPostId, setBusyPostId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [cats, result] = await Promise.all([
        fetchForumCategories(),
        fetchForumTopics({ categoryId: categoryId || undefined, page, limit: PAGE_SIZE }),
      ]);
      setCategories(cats ?? []);
      setTopics(result.topics ?? []);
      setTotal(result.total ?? 0);
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось загрузить темы форума'));
    } finally {
      setLoading(false);
    }
  }, [categoryId, page]);

  useEffect(() => {
    load();
  }, [load]);

  function changeCategory(value: string) {
    setCategoryId(value);
    setPage(1);
    setExpandedId(null);
  }

  async function moderate(topic: ForumTopic, payload: { isPinned?: boolean; isClosed?: boolean }) {
    setBusyTopicId(topic.id);
    try {
      await moderateForumTopic(topic.id, payload);
      toast.success('Тема обновлена');
      await load();
    } catch (e) {
      toast.error(getErrorMessage(e, 'Ошибка'));
    } finally {
      setBusyTopicId(null);
    }
  }

  async function toggleTopic(topic: ForumTopic) {
    if (expandedId === topic.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(topic.id);
    setPosts([]);
    setPostsLoading(true);
    try {
      const data = await fetchForumTopic(topic.id);
      setPosts(data.posts ?? []);
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось загрузить сообщения темы'));
    } finally {
      setPostsLoading(false);
    }
  }

  async function deletePost(post: ForumPost) {
    if (!window.confirm('Удалить это сообщение?')) return;
    setBusyPostId(post.id);
    try {
      await deleteForumPost(post.id);
      toast.success('Сообщение удалено');
      const data = await fetchForumTopic(post.topic_id);
      setPosts(data.posts ?? []);
      await load();
    } catch (e) {
      toast.error(getErrorMessage(e, 'Ошибка'));
    } finally {
      setBusyPostId(null);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div>
      <div className="ok-page-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 13, minWidth: 0 }}>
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
            <p className="ok-eyebrow">Пользователи</p>
            <h1 style={{ fontSize: 26 }}>Форум</h1>
            <p>Модерация тем и сообщений форума</p>
          </div>
        </div>
        <div className="ok-toolbar">
          <label className="label" style={{ marginRight: 4 }}>Категория</label>
          <select
            className="input"
            style={{ width: 'auto', minWidth: 190 }}
            value={categoryId}
            onChange={(e) => changeCategory(e.target.value)}
          >
            <option value="">Все категории</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
          <button type="button" className="btn btn-outline" onClick={load} disabled={loading}>
            <RefreshCw size={16} /> Обновить
          </button>
          <span className="badge">{total} тем</span>
        </div>
      </div>

      {loading ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="skeleton" style={{ height: 96, borderRadius: 20 }} />
          <div className="skeleton" style={{ height: 96, borderRadius: 20 }} />
          <div className="skeleton" style={{ height: 96, borderRadius: 20 }} />
        </div>
      ) : topics.length === 0 ? (
        <div className="ok-empty-inline" style={{ textAlign: 'center' }}>
          <MessagesSquare size={28} />
          <p>Тем нет</p>
          <p style={{ fontSize: 12.5 }}>В выбранной категории пока нет обсуждений.</p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {topics.map((topic) => {
            const expanded = expandedId === topic.id;
            const categoryName = topic.category?.name ?? topic.category_name;
            return (
              <article key={topic.id} className="ok-panel" style={{ padding: 16 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 7 }}>
                      <button
                        type="button"
                        className="ok-panel-row"
                        style={{ width: 'auto', display: 'inline-flex' }}
                        onClick={() => toggleTopic(topic)}
                        title={expanded ? 'Свернуть сообщения' : 'Показать сообщения'}
                      >
                        {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                        <strong style={{ fontSize: 14.5 }}>{topic.title}</strong>
                      </button>
                      {topic.is_pinned && <span className="badge">Закреплена</span>}
                      {topic.is_closed && <span className="badge">Закрыта</span>}
                    </div>
                    <p style={{ fontSize: 12, color: 'var(--muted)', marginTop: 5 }}>
                      {categoryName ? `${categoryName} · ` : ''}
                      {topic.author_name ?? 'Неизвестный автор'} · {formatDate(topic.created_at)}
                      {' · '}<MessageCircle size={11} style={{ display: 'inline', verticalAlign: -1 }} /> {topic.posts_count ?? 0}
                      {' · '}<Eye size={11} style={{ display: 'inline', verticalAlign: -1 }} /> {topic.views}
                    </p>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      disabled={busyTopicId === topic.id}
                      onClick={() => moderate(topic, { isPinned: !topic.is_pinned })}
                    >
                      {topic.is_pinned ? <PinOff size={14} /> : <Pin size={14} />}
                      {topic.is_pinned ? 'Открепить' : 'Закрепить'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      disabled={busyTopicId === topic.id}
                      onClick={() => moderate(topic, { isClosed: !topic.is_closed })}
                    >
                      {topic.is_closed ? <Unlock size={14} /> : <Lock size={14} />}
                      {topic.is_closed ? 'Открыть' : 'Закрыть'}
                    </button>
                  </div>
                </div>

                {expanded && (
                  <div style={{ marginTop: 14, borderTop: '1px solid var(--outline)', paddingTop: 12 }}>
                    {postsLoading ? (
                      <p style={{ color: 'var(--muted)', fontSize: 13 }}>Загрузка сообщений…</p>
                    ) : posts.length === 0 ? (
                      <p style={{ color: 'var(--muted)', fontSize: 13 }}>Сообщений нет</p>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {posts.map((post) => (
                          <div
                            key={post.id}
                            style={{
                              padding: 10,
                              borderRadius: 12,
                              background: 'var(--low)',
                              border: '1px solid var(--outline)',
                            }}
                          >
                            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                              <p style={{ fontSize: 12, fontWeight: 650, color: 'var(--text)' }}>
                                {post.author_name ?? 'Неизвестный автор'}
                                {post.is_first && <span className="badge" style={{ marginLeft: 6 }}>Первое сообщение</span>}
                              </p>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <span style={{ fontSize: 11, color: 'var(--muted)' }}>{formatDate(post.created_at)}</span>
                                {!post.is_first && (
                                  <button
                                    type="button"
                                    className="btn btn-outline btn-sm"
                                    disabled={busyPostId === post.id}
                                    onClick={() => deletePost(post)}
                                    title="Удалить сообщение"
                                  >
                                    <Trash2 size={13} /> Удалить
                                  </button>
                                )}
                              </div>
                            </div>
                            <p style={{ marginTop: 6, whiteSpace: 'pre-wrap', fontSize: 13.5, color: 'var(--muted)', lineHeight: 1.6 }}>
                              {post.body}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}

          {totalPages > 1 && (
            <div className="ok-toolbar" style={{ justifyContent: 'center' }}>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft size={14} /> Назад
              </button>
              <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>Страница {page} из {totalPages}</span>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={page >= totalPages || loading}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Вперёд <ChevronRight size={14} />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
