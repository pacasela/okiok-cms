import { useEffect, useRef, useState } from 'react';
import { Bell } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { navigate } from '@/lib/router';
import { fetchUnreadCount, fetchNotifications, markNotificationRead, markAllNotificationsRead } from '@/lib/api';
import { socket } from '@/lib/socket';
import type { Notification } from '@/lib/types';
import { formatDateTime } from '@/lib/utils';
import { cn } from '@/lib/utils';

/**
 * NotificationsBell — колокольчик с бейджем непрочитанных уведомлений и
 * выпадающим списком. Опрашивает /api/notifications/unread-count каждые 30 сек.
 */
export function NotificationsBell() {
  const { user } = useAuth();
  const [count, setCount] = useState(0);
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  // Дропдаун не должен переподписывать WS и перезагружать счётчик при каждом
  // открытии/закрытии — храним флаг в ref.
  const openRef = useRef(false);
  useEffect(() => { openRef.current = open; }, [open]);

  const refreshCount = () => {
    fetchUnreadCount().then((c) => setCount(c)).catch(() => {});
  };

  // Load initial count + listen for real-time notifications via WebSocket
  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    // Initial load
    fetchUnreadCount().then((c) => {
      if (!cancelled) setCount(c);
    }).catch(() => {});

    // Real-time: переспрашиваем сервер, а не просто +1. Иначе бейдж расходится
    // с фактом при повторной доставке или если уведомление уже прочитано.
    const unsub = socket.on('notification', (data) => {
      if (cancelled || !data.notification) return;
      fetchUnreadCount().then((c) => {
        if (!cancelled) setCount(c);
      }).catch(() => {});
      if (openRef.current) {
        setNotifications((prev) =>
          prev.some((n) => n.id === data.notification.id)
            ? prev
            : [data.notification, ...prev]
        );
      }
    });

    // Fallback polling every 60s in case WS misses something
    const interval = setInterval(refreshCount, 60000);

    return () => {
      cancelled = true;
      unsub();
      clearInterval(interval);
    };
  }, [user]);

  // Close on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (next) {
      setLoading(true);
      try {
        const data = await fetchNotifications(20);
        setNotifications(data.notifications ?? []);
        setCount(data.unread ?? 0);
      } catch {
        setNotifications([]);
      }
      setLoading(false);
    }
  }

  async function openNotification(n: Notification) {
    if (!n.read) {
      await markNotificationRead(n.id).catch(() => {});
      setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
      setCount((c) => Math.max(0, c - 1));
    }
    setOpen(false);
    if (n.link) navigate(n.link);
  }

  async function readAll() {
    await markAllNotificationsRead().catch(() => {});
    setNotifications((prev) => prev.map((x) => ({ ...x, read: true })));
    setCount(0);
  }

  if (!user) return null;

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        onClick={toggle}
        aria-label="Уведомления"
        title="Уведомления"
        className="ok-notif-btn relative inline-flex h-9 w-9 items-center justify-center rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-icon)] transition-colors hover:border-[var(--color-border-hover)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-primary)] focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus)]"
      >
        <Bell size={18} />
        {count > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--color-error)] px-1 text-[10px] font-bold text-white">
            {count > 99 ? '99+' : count}
          </span>
        )}
      </button>

      {open && (
        <div className="ok-notif-dropdown absolute right-0 top-full z-30 mt-2 w-80 max-h-[calc(100vh-5rem)] overflow-hidden rounded-[14px] border border-[var(--color-border)] bg-[var(--color-surface)] shadow-[var(--shadow-md)] animate-scale-in max-[760px]:fixed max-[760px]:inset-x-3 max-[760px]:top-16 max-[760px]:mt-0 max-[760px]:w-auto">
          <div className="flex items-center justify-between border-b border-[var(--color-border)] px-4 py-2">
            <p className="text-sm font-semibold text-[var(--color-text)]">Уведомления</p>
            {count > 0 && (
              <button
                onClick={readAll}
                className="text-xs font-medium text-[var(--color-primary)] hover:underline"
              >
                Прочитать все
              </button>
            )}
          </div>
          <div className="max-h-80 overflow-y-auto">
            {loading ? (
              <div className="p-4 text-center text-sm text-[var(--color-text-secondary)]">Загрузка...</div>
            ) : notifications.length === 0 ? (
              <div className="p-4 text-center text-sm text-[var(--color-text-secondary)]">Нет уведомлений</div>
            ) : (
              <>
                {notifications.map((n) => (
                  <button
                    key={n.id}
                    onClick={() => openNotification(n)}
                    className={cn(
                      'flex w-full flex-col gap-0.5 border-b border-[var(--color-border)] px-4 py-2.5 text-left transition-colors hover:bg-[var(--color-surface-hover)]',
                      !n.read && 'bg-[var(--color-blue-light)]'
                    )}
                  >
                    <span className={cn('text-sm font-medium', n.read ? 'text-[var(--color-text-secondary)]' : 'text-[var(--color-text)]')}>
                      {n.title}
                    </span>
                    {n.message && <span className="truncate text-xs text-[var(--color-text-secondary)]">{n.message}</span>}
                    <span className="text-[10px] text-[var(--color-text-secondary)]">{formatDateTime(n.created_at)}</span>
                  </button>
                ))}
                <button
                  onClick={() => { setOpen(false); navigate('/notifications'); }}
                  className="flex w-full items-center justify-center border-t border-[var(--color-border)] px-4 py-2.5 text-xs font-medium text-[var(--color-primary)] transition-colors hover:bg-[var(--color-surface-hover)]"
                >
                  Показать все уведомления →
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
