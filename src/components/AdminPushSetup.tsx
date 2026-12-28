import { useEffect, useState } from 'react';
import { BellOff, BellRing } from 'lucide-react';
import { subscribePush, getVapidKey } from '@/lib/api';
import { toast } from '@/components/Toast';

function pushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
  return outputArray;
}

async function getPushRegistration(): Promise<ServiceWorkerRegistration | null> {
  try {
    return await navigator.serviceWorker.ready;
  } catch {
    return null;
  }
}

async function ensureSubscribed(reg: ServiceWorkerRegistration): Promise<void> {
  const vapidKey = await getVapidKey();
  if (!vapidKey) throw new Error('push-not-configured');
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidKey),
    });
  }
  await subscribePush(sub.toJSON());
}

/**
 * Баннер в админке: подключает браузер администратора к Web Push.
 *
 * Раньше админ получал только in-app строки в колокольчике: Web Push
 * подписывался лишь вручную в настройках личного кабинета, а админка
 * об этом не напоминала. Теперь при уже выданном разрешении подписка
 * восстанавливается/синхронизируется сама, а без разрешения показывается
 * заметная кнопка «Включить push».
 */
export function AdminPushSetup() {
  const supported = pushSupported();
  const [checked, setChecked] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission>(
    supported ? Notification.permission : 'denied'
  );
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!supported) {
      setChecked(true);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const reg = await getPushRegistration();
        if (!reg) return;
        let sub = await reg.pushManager.getSubscription().catch(() => null);
        if (Notification.permission === 'granted') {
          try {
            if (!sub) {
              await ensureSubscribed(reg);
              sub = await reg.pushManager.getSubscription();
            } else {
              // Синхронизируем подписку с сервером (например, после очистки БД/переустановки).
              await subscribePush(sub.toJSON());
            }
          } catch {
            /* покажем баннер/кнопку — повторит пользователь */
          }
        }
        if (!cancelled) {
          setPermission(Notification.permission);
          setSubscribed(!!sub);
        }
      } finally {
        if (!cancelled) setChecked(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [supported]);

  if (!supported || !checked || subscribed) return null;

  async function enable() {
    setBusy(true);
    try {
      const perm = await Notification.requestPermission();
      setPermission(perm);
      if (perm !== 'granted') {
        toast.error('Разрешите уведомления для okiok.ru в настройках браузера');
        return;
      }
      const reg = await getPushRegistration();
      if (!reg) {
        toast.error('Service worker ещё не готов — обновите страницу');
        return;
      }
      await ensureSubscribed(reg);
      setSubscribed(true);
      toast.success('Push-уведомления включены');
    } catch (e: unknown) {
      const code = e instanceof Error ? e.message : '';
      toast.error(
        code === 'push-not-configured'
          ? 'Push-уведомления не настроены на сервере'
          : 'Не удалось включить push-уведомления'
      );
    } finally {
      setBusy(false);
    }
  }

  if (permission === 'denied') {
    return (
      <div className="mb-4 flex items-start gap-3 rounded-xl border border-white/10 bg-ink-800/60 px-4 py-3 text-xs text-cream-100/70">
        <BellOff size={16} className="mt-0.5 shrink-0 text-cream-100/50" />
        <span>
          Push-уведомления для админки заблокированы в браузере. Разрешите уведомления
          для <b>okiok.ru</b> (значок замка в адресной строке → «Уведомления» → «Разрешить»),
          затем обновите страницу.
        </span>
      </div>
    );
  }

  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-3">
      <BellRing size={18} className="shrink-0 text-amber-400" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-cream-50">Push-уведомления администратора выключены</p>
        <p className="text-xs text-cream-100/70">
          Включите, чтобы получать уведомления о модерации объявлений и товаров, магазинах,
          проверках, шопсах, жалобах и обращениях в поддержку — даже когда админка закрыта.
        </p>
      </div>
      <button type="button" onClick={enable} disabled={busy} className="btn-primary shrink-0 text-sm">
        {busy ? 'Подключение...' : 'Включить push'}
      </button>
    </div>
  );
}
