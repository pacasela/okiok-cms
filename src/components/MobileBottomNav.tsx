import { useEffect, useState } from 'react';
import { Home, Plus, MessageSquare, User as UserIcon, Play } from 'lucide-react';
import { useRouter } from '@/lib/router';
import type { Route } from '@/lib/router';
import { cn } from '@/lib/utils';
import { useAuth } from '@/lib/auth';
import { fetchUnreadMessages } from '@/lib/api';
import { socket } from '@/lib/socket';
import { CreateTypeModal } from './CreateTypeButton';

interface MobileBottomNavProps {
  route?: Route;
}

/**
 * Нижняя панель на мобильных — порядок шаблона:
 * Главная · Избранное · Подать (CTA) · Сообщения · Профиль.
 *
 * «Подать» открывает реальный выбор типа публикации (объявление / видео),
 * счётчик сообщений обновляется по WebSocket и раз в минуту.
 */
const ITEMS = [
  { label: 'Главная', icon: Home, path: '/', match: ['/'] },
  { label: 'Шопсы', icon: Play, path: '/shops', match: ['/shops'] },
  { label: 'Подать', icon: Plus, path: '/create', match: ['/create'], cta: true },
  { label: 'Сообщения', icon: MessageSquare, path: '/messages', match: ['/messages', '/support'] },
  { label: 'Профиль', icon: UserIcon, path: '/dashboard', match: ['/dashboard', '/wallet'] },
];

export function MobileBottomNav({ route: routeProp }: MobileBottomNavProps) {
  const { route: routeFromHook, navigate } = useRouter();
  const route = routeProp ?? routeFromHook;
  const { user } = useAuth();
  const [unread, setUnread] = useState(0);
  const [createTypeOpen, setCreateTypeOpen] = useState(false);

  useEffect(() => {
    if (!user) { setUnread(0); return; }
    let cancelled = false;

    fetchUnreadMessages().then((n) => { if (!cancelled) setUnread(n); }).catch(() => {});

    const unsub = socket.on('new_message', () => {
      if (!cancelled) setUnread((c) => c + 1);
    });

    const interval = setInterval(() => {
      fetchUnreadMessages().then((n) => { if (!cancelled) setUnread(n); }).catch(() => {});
    }, 60000);

    return () => {
      cancelled = true;
      unsub();
      clearInterval(interval);
    };
  }, [user]);

  function isActive(item: (typeof ITEMS)[number]): boolean {
    if (item.path === '/') return route.path === '/';
    if (item.path === '/dashboard') {
      // «Профиль» не должен подсвечиваться на «Избранном».
      return route.path.startsWith('/dashboard') && !route.path.startsWith('/dashboard/favorites');
    }
    return item.match.some((p) => route.path === p || route.path.startsWith(p));
  }

  return (
    <nav className="ok-bottom-nav" aria-label="Основная навигация">
      {ITEMS.map((item) => {
        const active = isActive(item);
        const Icon = item.icon;

        if (item.cta) {
          return (
            <button
              key={item.label}
              type="button"
              onClick={() => setCreateTypeOpen(true)}
              className={cn('ok-nav-item', 'ok-post-nav')}
              aria-label={item.label}
            >
              <span className="ok-nav-indicator">
                <Icon strokeWidth={2.6} />
              </span>
              <span>{item.label}</span>
            </button>
          );
        }

        return (
          <button
            key={item.label}
            type="button"
            onClick={() => navigate(item.path)}
            className={cn('ok-nav-item', active && 'active')}
            aria-label={item.label}
            aria-current={active ? 'page' : undefined}
          >
            <span className="ok-nav-indicator" style={{ position: 'relative' }}>
              <Icon strokeWidth={active ? 2.2 : 1.8} />
              {item.label === 'Сообщения' && unread > 0 && (
                <span className="ok-nav-badge">{unread > 99 ? '99+' : unread}</span>
              )}
            </span>
            <span>{item.label}</span>
          </button>
        );
      })}
      <CreateTypeModal open={createTypeOpen} onClose={() => setCreateTypeOpen(false)} />
    </nav>
  );
}
