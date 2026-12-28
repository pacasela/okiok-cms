/**
 * Автообновление открытой SPA после деплоя.
 *
 * Браузер не перезагружает страницу, когда на сервере появился новый билд:
 * вкладка продолжает жить на старых JS/CSS, и пользователь видит «старый
 * сайт» (кнопки на старом месте, старые отступы). Service worker обновляет
 * кэш, но уже загруженный бандл сам не переключится.
 *
 * Здесь мы сравниваем URL входного модуля из index.html с текущим и
 * перезагружаемся, когда появилась новая версия. Проверка идёт при возврате
 * на вкладку, при фокусе и раз в минуту; перезагружаемся только если
 * пользователь никуда не вводит длинный текст/черновик, чтобы не потерять
 * неотправленное сообщение.
 */
function entryScript(): string {
  const s = document.querySelector('script[type="module"][src*="/assets/"]');
  return s?.getAttribute('src') ?? '';
}

/** Есть ли непустой черновик в полях ввода. */
function hasDraft(): boolean {
  const nodes = document.querySelectorAll('input, textarea, [contenteditable="true"]');
  for (const el of nodes) {
    if (el instanceof HTMLInputElement) {
      if (['button', 'checkbox', 'radio', 'file', 'submit', 'range', 'color'].includes(el.type)) continue;
      if (el.value.trim()) return true;
    } else if (el instanceof HTMLTextAreaElement) {
      if (el.value.trim()) return true;
    } else if (el instanceof HTMLElement && el.isContentEditable && (el.textContent ?? '').trim()) {
      return true;
    }
  }
  return false;
}

let checking = false;

async function checkForNewBuild(): Promise<void> {
  if (checking || document.visibilityState !== 'visible') return;
  checking = true;
  try {
    const html = await (await fetch('/', { cache: 'no-store' })).text();
    const match = html.match(/<script[^>]+type="module"[^>]+src="([^"]+)"/i)
      || html.match(/src="(\/assets\/index\.[^"]+\.js)"/i);
    const next = match?.[1] ?? '';
    const current = entryScript();
    if (next && current && next !== current && !hasDraft()) {
      window.location.reload();
    }
  } catch {
    /* офлайн или сервер недоступен — проверим позже */
  } finally {
    checking = false;
  }
}

export function watchForUpdates(): void {
  if (typeof window === 'undefined') return;
  document.addEventListener('visibilitychange', () => { void checkForNewBuild(); });
  window.addEventListener('focus', () => { void checkForNewBuild(); });
  window.setInterval(() => { void checkForNewBuild(); }, 60_000);
}
