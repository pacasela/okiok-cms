/* global navigator, window, sessionStorage */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', function () {
    var SW_VERSION = '9';
    var RELOAD_KEY = 'okiok_sw_reload';
    navigator.serviceWorker
      .register('/sw.js?v=' + SW_VERSION, { scope: '/' })
      .then(function (reg) {
        if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        reg.addEventListener('updatefound', function () {
          var sw = reg.installing;
          if (!sw) return;
          sw.addEventListener('statechange', function () {
            if (sw.state === 'activated' && navigator.serviceWorker.controller) {
              try {
                if (sessionStorage.getItem(RELOAD_KEY) === '1') return;
                sessionStorage.setItem(RELOAD_KEY, '1');
              } catch (e) {}
              window.location.reload();
            }
          });
        });
      })
      .catch(function (err) {
        console.warn('[sw] registration failed:', err);
      });
  });
}
