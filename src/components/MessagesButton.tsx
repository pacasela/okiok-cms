import { useEffect, useState } from 'react';
import { MessageSquare } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { navigate } from '@/lib/router';
import { fetchUnreadMessages } from '@/lib/api';
import { socket } from '@/lib/socket';
import { cn } from '@/lib/utils';

interface MessagesButtonProps {
  className?: string;
}

/**
 * MessagesButton — кнопка «Сообщения» в шапке со счётчиком непрочитанных
 * диалогов. Оформление — шаблонное `.icon-btn` + `.counter`.
 *
 * Счётчик обновляется по WebSocket и раз в минуту — на случай, если
 * событие потерялось при переподключении.
 */
export function MessagesButton({ className }: MessagesButtonProps) {
  const { user } = useAuth();
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!user) { setCount(0); return; }
    let cancelled = false;

    fetchUnreadMessages()
      .then((n) => { if (!cancelled) setCount(n); })
      .catch(() => {});

    const unsub = socket.on('new_message', () => {
      if (!cancelled) setCount((c) => c + 1);
    });

    const interval = setInterval(() => {
      fetchUnreadMessages()
        .then((n) => { if (!cancelled) setCount(n); })
        .catch(() => {});
    }, 60000);

    return () => {
      cancelled = true;
      unsub();
      clearInterval(interval);
    };
  }, [user]);

  if (!user) return null;

  return (
    <button
      onClick={() => navigate('/messages')}
      aria-label={count > 0 ? `Сообщения, непрочитанных: ${count}` : 'Сообщения'}
      title="Сообщения"
      className={cn('ok-icon-btn', className)}
    >
      <MessageSquare />
      {count > 0 && <span className="ok-counter">{count > 99 ? '99+' : count}</span>}
    </button>
  );
}
