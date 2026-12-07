import { useEffect, useState, useCallback } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import {
  fetchNotifications,
  markNotificationRead,
  markAllNotificationsRead,
} from '@/lib/api';
import { AppLayout } from '@/components/AppLayout';
import type { Category, SiteSettings, Notification } from '@/lib/types';
import { formatDateTime, cn } from '@/lib/utils';
import { useSEO } from '@/lib/seo';
import { navigate } from '@/lib/router';

const PAGE_SIZE = 50;

interface NotificationsPageProps {
  settings: SiteSettings | null;
  categories: Category[];
  onSearch: (query: string, city: string) => void;
}

/**
 * Уведомления в оформлении шаблона: список карточек, отметка о прочтении,
 * «Прочитать все» и подгрузка следующих страниц.
 */
export function NotificationsPage({ settings, categories, onSearch }: NotificationsPageProps) {
  const { user } = useAuth();
  useSEO({ title: `Уведомления — ${settings?.site_name ?? 'OkiOk'}`, noindex: true });
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(true);
  const [unread, setUnread] = useState(0);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);

  const load = useCallback(async (p: number, replace = false) => {
    setLoading(true);
    try {
      const data = await fetchNotifications(PAGE_SIZE, (p - 1) * PAGE_SIZE);
      const list = data.notifications ?? [];
      setNotifications(replace ? list : (prev) => [...prev, ...list]);
      setUnread(data.unread ?? 0);
      setHasMore(list.length === PAGE_SIZE);
    } catch {
      setNotifications([]);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!user) return;
    load(1, true);
  }, [user, load]);

  async function handleRead(n: Notification) {
    if (!n.read) {
      await markNotificationRead(n.id).catch(() => {});
      setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
      setUnread((c) => Math.max(0, c - 1));
    }
    if (n.link) navigate(n.link);
  }

  async function handleReadAll() {
    await markAllNotificationsRead().catch(() => {});
    setNotifications((prev) => prev.map((x) => ({ ...x, read: true })));
    setUnread(0);
  }

  function loadMore() {
    const next = page + 1;
    setPage(next);
    load(next);
  }

  return (
    <AppLayout settings={settings} categories={categories} onSearch={onSearch}>
      <div className="ok-page-head">
        <div>
          <p className="ok-eyebrow">Личный кабинет</p>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Bell size={28} /> Уведомления
          </h1>
          <p>{unread > 0 ? `${unread} непрочитанных` : 'Все уведомления прочитаны'}</p>
        </div>
        {unread > 0 && (
          <button type="button" className="btn btn-tonal" onClick={handleReadAll}>
            <CheckCheck size={18} />
            Прочитать все
          </button>
        )}
      </div>

      {notifications.length === 0 && !loading ? (
        <div className="ok-empty-state">
          <Bell size={42} />
          <h3>Нет уведомлений</h3>
          <p>Здесь появятся ответы на объявления, сообщения и новости сервиса.</p>
        </div>
      ) : (
        <div className="ok-notification-list">
          {notifications.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => handleRead(n)}
              className={cn('ok-panel ok-notification', !n.read && 'unread')}
            >
              <span className="ok-notification-top">
                <strong>{n.title}</strong>
                {!n.read && <span className="ok-notification-dot" aria-label="Непрочитано" />}
              </span>
              {n.message && <span className="ok-muted ok-notification-text">{n.message}</span>}
              <span className="ok-muted ok-notification-date">{formatDateTime(n.created_at)}</span>
            </button>
          ))}
        </div>
      )}

      {hasMore && notifications.length > 0 && (
        <div className="ok-form-actions" style={{ justifyContent: 'center' }}>
          <button type="button" className="btn btn-outline" onClick={loadMore} disabled={loading}>
            {loading ? 'Загрузка…' : 'Показать ещё'}
          </button>
        </div>
      )}
    </AppLayout>
  );
}
