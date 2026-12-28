/* global self, fetch, AbortController, setTimeout, clearTimeout, caches, Response */
/**
 * Навигационные запросы (HTML страниц) всегда идут в сеть — свежий index.html
 * не должен подменяться устаревшим кэшем. Если сети нет или сервер не ответил
 * за 10 секунд, показываем заранее закэшированную offline.html вместо
 * браузерной ошибки «Нет подключения к интернету».
 */
(function () {
  'use strict';

  var NETWORK_TIMEOUT_MS = 10000;

  function offlineResponse() {
    return caches.match('/offline.html', { ignoreSearch: true }).then(function (cached) {
      if (cached) return cached;
      return new Response(
        '<!doctype html><html lang="ru"><meta charset="utf-8"><title>Нет подключения</title>' +
          '<body style="font-family:system-ui,sans-serif;padding:32px;text-align:center">' +
          '<h1>Нет подключения к интернету</h1><p>Проверьте сеть и попробуйте ещё раз.</p>' +
          '<button onclick="location.reload()">Повторить</button></body></html>',
        { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      );
    });
  }

  self.addEventListener('fetch', function (event) {
    var req = event.request;
    if (req.mode !== 'navigate' || req.method !== 'GET') return;
    var url;
    try {
      url = new URL(req.url);
    } catch (e) {
      return;
    }
    if (url.origin !== self.location.origin) return;
    if (
      url.pathname.indexOf('/api/') === 0 ||
      url.pathname.indexOf('/uploads/') === 0 ||
      url.pathname.indexOf('/modules/') === 0 ||
      url.pathname.indexOf('/.well-known/') === 0
    ) {
      return;
    }
    event.respondWith(
      new Promise(function (resolve) {
        var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        var timer = setTimeout(function () {
          if (controller) controller.abort();
        }, NETWORK_TIMEOUT_MS);
        var options = controller ? { signal: controller.signal } : undefined;
        fetch(req, options)
          .then(function (res) {
            clearTimeout(timer);
            resolve(res);
          })
          .catch(function () {
            clearTimeout(timer);
            resolve(offlineResponse());
          });
      })
    );
  });
})();
