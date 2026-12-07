// Демонстрационный модуль платформы.
// Загружается как <script type="module"> и регистрирует себя в window.SiteRuntime.
// Никаких сборщиков не нужно: это обычный браузерный ES-модуль.

window.SiteRuntime.registerModule({
  id: 'demo-banner',

  onReady(ctx) {
    console.log('[demo-banner] ready', ctx.template?.id);
  },

  slots: {
    'content.before'(el) {
      const box = document.createElement('div');
      box.className = 'ok-panel';
      box.style.margin = '14px 0';
      box.style.padding = '12px 16px';
      box.style.display = 'flex';
      box.style.alignItems = 'center';
      box.style.gap = '10px';
      box.style.fontSize = '13px';

      const text = document.createElement('span');
      text.textContent = 'Добро пожаловать!';
      text.style.flex = '1';

      const close = document.createElement('button');
      close.type = 'button';
      close.textContent = '×';
      close.setAttribute('aria-label', 'Скрыть');
      close.style.cssText =
        'border:0;background:none;color:var(--muted);font-size:20px;line-height:1;cursor:pointer;padding:0 4px;';
      close.addEventListener('click', () => box.remove());

      box.append(text, close);
      el.appendChild(box);

      return () => box.remove();
    },
  },

  onRoute(ctx) {
    document.documentElement.dataset.demoRoute = ctx.route.path;
  },

  onEvent(name, detail) {
    if (name === 'route') console.log('[demo-banner] route', detail);
  },
});
