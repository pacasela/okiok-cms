import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

/**
 * Глобальный error boundary в стиле OkiOk. Ловит ошибки рендера дочерних
 * компонентов и показывает понятный экран вместо «белого экрана смерти».
 * Пользователь может перезагрузить страницу кнопкой.
 */
export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Логируем ошибку в консоль для диагностики (без отправки на сервер).
    console.error('[ErrorBoundary] Ошибка рендера:', error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="fixed inset-0 flex items-center justify-center bg-[var(--scrim)] p-6">
          <div
            className="flex w-full max-w-[400px] flex-col items-center gap-4 rounded-2xl border px-8 py-10 text-center shadow-2xl"
            style={{
              background: 'color-mix(in srgb, var(--card) 96%, transparent)',
              borderColor: 'var(--outline)',
              color: 'var(--text)',
            }}
          >
            <div className="flex h-14 w-14 items-center justify-center rounded-full border border-red-500/30 bg-red-500/15">
              <svg
                viewBox="0 0 24 24"
                className="h-7 w-7 text-red-400"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                <line x1="12" y1="9" x2="12" y2="13" />
                <line x1="12" y1="17" x2="12.01" y2="17" />
              </svg>
            </div>
            <h1 className="font-[Inter,system-ui,sans-serif] text-lg font-semibold">
              Что-то пошло не так
            </h1>
            <p className="text-sm leading-relaxed opacity-75">
              Произошла непредвиденная ошибка. Мы уже в курсе — попробуйте
              перезагрузить страницу.
            </p>
            {this.state.error?.message ? (
              <p
                className="w-full truncate rounded-lg px-3 py-2 text-xs"
                style={{ background: 'var(--container)', color: 'var(--muted)' }}
              >
                {this.state.error.message}
              </p>
            ) : null}
            <button
              type="button"
              onClick={this.handleReload}
              className="mt-2 rounded-xl bg-gradient-to-tr from-blue-600 via-emerald-400 to-pink-500 px-6 py-2.5 text-sm font-semibold text-white shadow-lg shadow-blue-600/30 transition hover:opacity-90"
            >
              Перезагрузить
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
