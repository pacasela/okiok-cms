// Глобальный индикатор загрузки запросов к API.
// Лёгкий стор на основе событий: счётчик активных запросов,
// при переходе 0 -> >0 показываем Loader, при возврате к 0 — скрываем.

type Listener = (count: number) => void;

let activeRequests = 0;
const listeners = new Set<Listener>();

function emit() {
  for (const l of listeners) l(activeRequests);
}

/** Вызывается при старте любого запроса к API. */
export function loadingStart(): void {
  activeRequests += 1;
  emit();
}

/** Вызывается при завершении/ошибке любого запроса к API. */
export function loadingEnd(): void {
  activeRequests = Math.max(0, activeRequests - 1);
  emit();
}

/** Текущее число активных запросов. */
export function getActiveRequests(): number {
  return activeRequests;
}

/**
 * Подписка на изменения счётчика. Возвращает функцию отписки.
 * Хук-useState-совместимый: слушатель получает новое значение счётчика.
 */
export function subscribeLoading(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}