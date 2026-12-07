import { useState, useEffect } from 'react';
import { subscribePush, unsubscribePush, getVapidKey } from '@/lib/api';
import { toast } from '@/components/Toast';
import { Bell, BellOff } from 'lucide-react';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

/**
 * Используем ЕДИНЫЙ PWA service worker (/sw.js): регистрировать второй SW
 * (/push-sw.js) на том же scope '/' нельзя — они перезаписывали друг друга.
 */
async function getPushRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return null;
  }
  try {
    return await navigator.serviceWorker.ready;
  } catch {
    return null;
  }
}

export function PushRegistration() {
  const [supported] = useState(
    () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
  );
  const [subscribed, setSubscribed] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!supported) return;
    let cancelled = false;
    (async () => {
      const reg = await getPushRegistration();
      if (!reg || cancelled) return;
      try {
        const sub = await reg.pushManager.getSubscription();
        if (!cancelled) setSubscribed(!!sub);
      } catch {
        /* push недоступен в этом браузере */
      }
    })();
    return () => { cancelled = true; };
  }, [supported]);

  if (!supported) return null;

  async function toggle() {
    setLoading(true);
    try {
      const reg = await getPushRegistration();
      if (!reg) {
        toast.error('Service worker не доступен');
        return;
      }
      if (subscribed) {
        const sub = await reg.pushManager.getSubscription();
        if (sub) {
          await unsubscribePush(sub.endpoint);
          await sub.unsubscribe();
        }
        setSubscribed(false);
        toast.info('Уведомления отключены');
      } else {
        const perm = await Notification.requestPermission();
        if (perm !== 'granted') {
          toast.error('Разрешите уведомления в браузере');
          return;
        }
        const vapidKey = await getVapidKey();
        if (!vapidKey) {
          toast.error('Push-уведомления не настроены на сервере');
          return;
        }
        const sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidKey),
        });
        await subscribePush(sub.toJSON());
        setSubscribed(true);
        toast.success('Уведомления включены');
      }
    } catch (e) {
      console.error('[push]', e);
      toast.error('Не удалось настроить уведомления');
    } finally {
      setLoading(false);
    }
  }

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={loading}
      className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 px-4 py-2.5 text-sm text-cream-100/80 transition-all hover:bg-white/5 disabled:opacity-50"
    >
      {subscribed ? <Bell size={18} className="text-[#34d399]" /> : <BellOff size={18} />}
      {subscribed ? 'Веб-уведомления включены' : 'Включить веб-уведомления'}
    </button>
  );
}
