import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import ErrorBoundary from './components/ErrorBoundary.tsx';
import { ThemeProvider } from './lib/theme';
import { TemplatesProvider, applyActiveTemplate } from './lib/templates';
import { installGlobalRuntime } from './lib/moduleRuntime';
import { installCspWatcher } from './lib/csp';
import { watchForUpdates } from './lib/watchForUpdates';
import { installOkiOkRuntime, loadActiveModules } from './lib/okiokModules';
import './index.css';
// Scoped-стили классификации используют только токены тем OkiOk.
import './styles/classification.css';

// Наблюдаем за CSP-нарушениями с самого старта: заблокированные хосты
// попадают в блок-лист сессии и больше не инъектируются в DOM.
installCspWatcher();

// window.SiteRuntime должен существовать до загрузки скриптов шаблона/модулей.
installGlobalRuntime();

// window.OkiOk — контракт для полноценных runtime-модулей (React, API, слоты).
installOkiOkRuntime();
void loadActiveModules();

// Раннее применение шаблона: тема, CSS, токены и JS-модули.
void applyActiveTemplate();

// После монтирования React убираем статический boot-лоадер из index.html.
// Реальный «профессиональный» лоадер (полноэкранный) продолжает управляться
// приложением и исчезает только после полной готовности контента.
function removeBootLoader() {
  const el = document.getElementById('boot-loader');
  if (el) {
    el.parentNode?.removeChild(el);
  }
  const style = document.getElementById('boot-loader-style');
  if (style) style.parentNode?.removeChild(style);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TemplatesProvider>
      <ThemeProvider>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </ThemeProvider>
    </TemplatesProvider>
  </StrictMode>
);

removeBootLoader();

// Открытая вкладка не должна оставаться на старой сборке после деплоя.
watchForUpdates();
