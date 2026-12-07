/* global self */
/**
 * Push-обработчик единого service worker (подключается через workbox.importScripts).
 * Раньше для push регистрировался второй SW на том же scope '/', что приводило
 * к конфликту. Теперь push живёт внутри основного PWA service worker.
 */
(function () {
  'use strict';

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
