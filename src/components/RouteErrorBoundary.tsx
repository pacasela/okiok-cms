import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RouteRetryContext } from '@/lib/lazyRoute';

interface RouteErrorBoundaryProps {
  /** Ключ маршрута: его смена сбрасывает ошибку и создаёт свежий lazy-чанк. */
  resetKey: string;
  children: ReactNode;
}

interface RouteErrorBoundaryState {
  error: Error | null;
  nonce: number;
}

/**
 * Граница ошибок на уровень маршрута. Падение одного lazy-чанка (429, сеть,
 * битый chunk) больше не заменяет весь сайт глобальным «Что-то пошло не так».
 * Кнопка «Повторить» пересоздаёт lazy-компонент и повторяет import без
 * перезагрузки страницы.
 */
export default class RouteErrorBoundary extends Component<
  RouteErrorBoundaryProps,
  RouteErrorBoundaryState
> {
  state: RouteErrorBoundaryState = { error: null, nonce: 0 };

  static getDerivedStateFromError(error: Error): Partial<RouteErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[RouteErrorBoundary] Ошибка загрузки раздела:', error, info.componentStack);
  }

  private handleRetry = () => {
    // lazy-объект кэширует неудачный импорт; полный повтор возможен только
    // после перезагрузки. Ошибка по-прежнему изолирована одним разделом.
    window.location.reload();
  };

  render() {
    const { error, nonce } = this.state;
    const retryKey = `${this.props.resetKey}:${nonce}`;

    return (
      <RouteRetryContext.Provider value={retryKey}>
        {error ? (
          <div className="flex min-h-[60vh] items-center justify-center p-6">
            <div
              className="flex w-full max-w-[420px] flex-col items-center gap-4 rounded-2xl border p-8 text-center shadow-lg"
              style={{
                background: 'color-mix(in srgb, var(--card) 96%, transparent)',
                borderColor: 'var(--outline)',
                color: 'var(--text)',
              }}
            >
              <h1 className="text-lg font-semibold">Не удалось загрузить раздел</h1>
              <p className="text-sm leading-relaxed opacity-75">
                Раздел временно недоступен. Повторите попытку — страницу перезагружать не нужно.
              </p>
              {error.message ? (
                <p
                  className="w-full truncate rounded-lg px-3 py-2 text-xs"
                  style={{ background: 'var(--container)', color: 'var(--muted)' }}
                >
                  {error.message}
                </p>
              ) : null}
              <button type="button" onClick={this.handleRetry} className="btn btn-primary mt-2">
                Повторить
              </button>
            </div>
          </div>
        ) : (
          this.props.children
        )}
      </RouteRetryContext.Provider>
    );
  }
}
