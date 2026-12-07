// Простое in-memory кэширование частых GET-запросов API.
// Не требует внешних зависимостей (Redis). Подходит для одного Node-процесса.
// Для критичных данных (категории, настройки сайта, популярные/новые объявления)
// используется короткий TTL — контент остаётся актуальным, а БД разгружается.

class MemoryCache {
  constructor() {
    this.store = new Map();
    // Периодическая очистка просроченных ключей (каждые 60s).
    this.timer = setInterval(() => this.prune(), 60 * 1000);
    if (this.timer.unref) this.timer.unref();
  }

  _now() {
    return Date.now();
  }

  /**
   * Положить значение в кэш.
   * @param {string} key
   * @param {unknown} value
   * @param {number} ttlMs Время жизни в миллисекундах.
   */
  set(key, value, ttlMs) {
    this.store.set(key, {
      value,
      expiresAt: this._now() + ttlMs,
    });
  }

  /**
   * Достать значение из кэша. Возвращает undefined, если ключа нет
   * или он просрочен (в таком случае ключ удаляется).
   * @param {string} key
   */
  get(key) {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this._now()) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value;
  }

  /** Удалить один ключ. */
  del(key) {
    this.store.delete(key);
  }

  /** Сбросить весь кэш. */
  flush() {
    this.store.clear();
  }

  /** Удалить просроченные записи. */
  prune() {
    const now = this._now();
    for (const [key, entry] of this.store) {
      if (entry.expiresAt <= now) this.store.delete(key);
    }
  }

  /** Количество записей (для диагностики). */
  get size() {
    return this.store.size;
  }
}

const cache = new MemoryCache();

/** Хелпер: короткий TTL для быстрых публичных данных. */
export const TTL = {
  SHORT: 30 * 1000, // 30s — объявления, часто меняются
  MEDIUM: 5 * 60 * 1000, // 5m — категории, настройки сайта
  LONG: 15 * 60 * 1000, // 15m — статические справочники
};

export default cache;