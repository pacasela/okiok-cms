/* global self */
/**
 * Push-обработчик единого service worker (подключается через workbox.importScripts).
 * Раньше для push регистрировался второй SW на том же scope '/', что приводило
 * к конфликту. Теперь push живёт внутри основного PWA service worker.
 */
(function () {
  'use strict';

  function urlBase64ToUint8Array(base64String) {
    var padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    var base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    var rawData = atob(base64);
    var outputArray = new Uint8Array(rawData.length);
    for (var i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
    return outputArray;
  }

  // Браузер перевыпустил подписку (ротация endpoint/ключей) — переподписываем
  // на сервере, иначе админ тихо перестал бы получать пуши.
  self.addEventListener('pushsubscriptionchange', function (event) {
    event.waitUntil(
      (async function () {
        try {
          var res = await fetch('/api/push/vapid-key', { credentials: 'include' });
          var data = await res.json();
          if (!data || !data.key) return;
          var sub = await self.registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(data.key),
          });
          await fetch('/api/push/subscribe', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(sub.toJSON()),
          });
        } catch (e) {
          /* повторится при следующем визите админки */
        }
      })()
    );
  });

  self.addEventListener('push', function (event) {
    if (!event.data) return;
    var payload = {};
    try {
      payload = event.data.json();
    } catch (e) {
      payload = { title: 'Уведомление', body: event.data.text() };
    }

    var link = payload.data && payload.data.link ? String(payload.data.link) : '/';
    // Внутренние ссылки только: не даём уведомлению увести пользователя на
    // внешний/псевдо-протокол.
    if (!/^\/(?!\/)/.test(link)) link = '/';

    var options = {
      body: payload.body || '',
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192-maskable.png',
      vibrate: [100, 50, 100],
      data: { link: link },
    };
    event.waitUntil(self.registration.showNotification(payload.title || 'OkiOk', options));
  });

  self.addEventListener('notificationclick', function (event) {
    event.notification.close();
    var url = (event.notification.data && event.notification.data.link) || '/';
    event.waitUntil(
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clients) {
        for (var i = 0; i < clients.length; i += 1) {
          if ('focus' in clients[i]) {
            clients[i].navigate(url);
            return clients[i].focus();
          }
        }
        return self.clients.openWindow(url);
      })
    );
  });
})();
