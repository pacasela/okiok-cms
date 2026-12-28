import { useEffect, useRef, type ReactNode } from 'react';
import DOMPurify from 'dompurify';
import { Header } from './Header';
import { Footer } from './Footer';
import { BottomNav } from './BottomNav';
import { ScrollToTop } from './ScrollToTop';
import { TemplateSlot } from './TemplateSlot';
import { ModuleSlot } from '@/lib/okiokModules';
import { cn } from '@/lib/utils';
import { canLoadExternal } from '@/lib/csp';
import type { SiteSettings, Category } from '@/lib/types';

/**
 * AppLayout — оболочка приложения в оформлении шаблона OkiOk.
 *
 * Пропсы полностью совместимы с прежним Layout:
 * - children — содержимое страницы
 * - settings — настройки сайта
 * - categories — категории
 * - onSearch — колбэк поиска (query, city)
 * - initialQuery, initialCity — начальные значения поиска
 * - hideFooter — скрыть футер
 * - hideBottomNav — скрыть нижнюю навигацию
 * - flush — контент на весь экран (чат): без max-w, горизонтальных и нижних
 *   отступов у <main>, страница не прокручивается целиком
 *
 * Структура: Header → main.ok-container → Footer → BottomNav.
 * Никаких декоративных «пятен»: фон — surface выбранной темы.
 */
interface AppLayoutProps {
  children: ReactNode;
  settings: SiteSettings | null;
  categories: Category[];
  onSearch: (query: string, city: string) => void;
  initialQuery?: string;
  initialCity?: string;
  hideFooter?: boolean;
  hideBottomNav?: boolean;
  flush?: boolean;
}

/**
 * Аналитика — админ-конфигурируемые поля site_settings. Их содержимое НЕ
 * доверено: запись в БД может быть скомпрометирована, поэтому:
 *
 * 1) разметка проходит жёсткий whitelist DOMPurify (никаких script/iframe/
 *    object/embed/base/form/input/svg/math/link/meta/style, srcdoc, style и т.п.);
 * 2) инлайновый JS НЕ исполняется — создавать <script> с textContent из БД
 *    означало бы буквально исполнять произвольный код. Вместо этого с рамками
 *    загружаются только внешние скрипты с https-адресов из whitelist хостов;
 * 3) <script> создаётся через createElement('script') + src — innerHTML его
 *    всё равно не выполнил бы, а теперь поведение явное и контролируемое;
 * 4) перед созданием <script> проверяется CSP-разрешение хоста (default-deny):
 *    заблокированные CSP аналитика/видео не инъектируются в DOM.
 */
const ANALYTICS_SCRIPT_HOSTS = new Set([
  'mc.yandex.ru',
  'yandex.ru',
  'yandex.st',
  'www.google-analytics.com',
  'ssl.google-analytics.com',
  'www.googletagmanager.com',
  'connect.facebook.net',
  'vk.com',
  'static.vk.com',
]);
const mountedAnalyticsScripts = new Set<string>();

function sanitizeAnalyticsHtml(html: string): string {
  if (typeof window === 'undefined') return '';
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ['div', 'span', 'p', 'a', 'b', 'i', 'em', 'strong', 'u', 'br', 'ul', 'ol', 'li', 'img'],
    ALLOWED_ATTR: ['href', 'src', 'alt', 'title', 'target', 'rel'],
    FORBID_TAGS: [
      'script', 'iframe', 'object', 'embed', 'base', 'form', 'input', 'button', 'textarea',
      'select', 'option', 'svg', 'math', 'link', 'meta', 'style', 'noscript', 'template',
      'frame', 'frameset', 'applet', 'param', 'audio', 'video', 'source', 'track',
    ],
    FORBID_CONTENTS: ['script', 'style', 'iframe', 'object', 'embed', 'noscript', 'template'],
    FORBID_ATTR: [
      'srcdoc', 'formaction', 'data', 'style', 'xlink:href', 'xmlns', 'sandbox',
      'integrity', 'nonce', 'background', 'poster',
    ],
    ALLOWED_URI_REGEXP: /^https:\/\//i,
    // KEEP_CONTENT по умолчанию (true) сохраняет текст внутри разрешённых
    // div/span/... ; содержимое script/style/iframe/... удаляется FORBID_CONTENTS.
  });
}

/** Только внешние https-скрипты из whitelist — никакого инлайнового JS. */
function collectAnalyticsScriptUrls(html: string): string[] {
  if (typeof window === 'undefined') return [];
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const urls = new Set<string>();
  doc.querySelectorAll('script[src]').forEach((el) => {
    const raw = el.getAttribute('src') ?? '';
    let url: URL;
    try {
      url = new URL(raw, window.location.href);
    } catch {
      return;
    }
    if (url.protocol !== 'https:') return;
    if (!ANALYTICS_SCRIPT_HOSTS.has(url.hostname.toLowerCase())) return;
    if (url.username || url.password) return;
    // Дополнительная проверка CSP: по умолчанию внешние хосты запрещены,
    // список разрешённых задаётся window.__OKIOK_CSP_ALLOWED_HOSTS__.
    if (!canLoadExternal(url.href)) return;
    urls.add(url.href);
  });
  return Array.from(urls);
}

function mountAnalytics(html: string, host: HTMLElement): void {
  // Сначала чистим разметку: в result не может остаться <iframe srcdoc>, <script>,
  // <object>, обработчиков on* и атрибутов style/data/formaction/xlink:href.
  host.innerHTML = sanitizeAnalyticsHtml(html);
  for (const src of collectAnalyticsScriptUrls(html)) {
    if (mountedAnalyticsScripts.has(src)) continue;
    mountedAnalyticsScripts.add(src);
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    host.appendChild(script);
  }
}

export function AppLayout({
  children,
  settings,
  categories,
  onSearch,
  initialQuery,
  initialCity,
  hideFooter,
  hideBottomNav,
  flush,
}: AppLayoutProps) {
  const bodyAnalyticsRef = useRef<HTMLDivElement | null>(null);

  // Аналитика в <head>: вставляем analytics_head (метрика, счётчики) один раз.
  useEffect(() => {
    const raw = settings?.analytics_head ?? '';
    let host = document.getElementById('board-analytics-head');
    if (!raw) {
      host?.remove();
      return;
    }
    if (!host) {
      host = document.createElement('div');
      host.id = 'board-analytics-head';
      document.head.appendChild(host);
    }
    mountAnalytics(raw, host);
  }, [settings?.analytics_head]);

  // Аналитика / онлайн-консультант в body — те же правила, что и для head.
  useEffect(() => {
    const host = bodyAnalyticsRef.current;
    const raw = `${settings?.analytics_body ?? ''}${settings?.online_consultant_code ?? ''}`;
    if (!host) return;
    mountAnalytics(raw, host);
  }, [settings?.analytics_body, settings?.online_consultant_code]);

  // Реальная высота нижнего меню (включая safe-area) в CSS-переменную:
  // строка ввода в чате резервирует ровно столько, сколько занимает меню,
  // иначе под ней оставалась лишняя полоса.
  useEffect(() => {
    const nav = document.querySelector<HTMLElement>('.ok-bottom-nav');
    if (!nav) return;
    const apply = () => {
      const h = Math.round(nav.getBoundingClientRect().height);
      document.documentElement.style.setProperty('--bottom-nav-real', `${h}px`);
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(nav);
    return () => ro.disconnect();
  }, []);

  return (
    <div
      className={cn(
        'relative bg-[var(--surface)] text-[var(--text)]',
        // 100dvh, а не 100vh: на телефоне адресная строка динамическая, и
        // 100vh оставлял под нижним меню пустую полосу.
        flush ? 'h-[100dvh] overflow-hidden' : 'min-h-screen'
      )}
    >
      {/* Аналитика / онлайн-консультант в body */}
      <div ref={bodyAnalyticsRef} className="hidden" aria-hidden />

      <div className={cn('flex flex-col', flush ? 'h-[100dvh]' : 'min-h-screen')}>
        <Header
          settings={settings}
          categories={categories}
          onSearch={onSearch}
          initialQuery={initialQuery}
          initialCity={initialCity}
        />
        <TemplateSlot name="header.after" />

        {/* Без футера (auth/редактор) — большой pb, чтобы контент не прятался под BottomNav;
            с футером — скромный pb, отступ задаёт сам футер.
            В режиме flush отступов нет: страница сама управляет своим отступом
            (чат добавляет pb под нижнюю навигацию). */}
        <main
          data-flush={flush ? '' : undefined}
          className={
            flush
              ? 'flex w-full flex-1 flex-col min-h-0'
              : cn('ok-container flex-1', hideFooter ? 'pb-24 md:pb-16' : 'pb-6')
          }
        >
          <TemplateSlot name="content.before" />
          {children}
          <TemplateSlot name="content.after" />
        </main>

        {!hideFooter && (
          <>
            <TemplateSlot name="footer.before" />
            <div className="ok-container">
              <Footer settings={settings} categories={categories} />
            </div>
          </>
        )}
      </div>

      {!hideBottomNav && <BottomNav />}
      <ScrollToTop />
      {/* Глобальные всплывающие модулей (например, рекламные уведомления). */}
      <ModuleSlot name="global.popup" />
      <TemplateSlot name="body.end" />
    </div>
  );
}
