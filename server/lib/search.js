// Помощники «умного» поиска: нормализация запроса, синонимы и безопасные
// LIKE-паттерны. Чистые функции без БД, чтобы их можно было покрыть тестами.

/** Экранирует спецсимволы LIKE (%, _, \) для использования с ESCAPE '\'. */
export function escapeLike(value) {
  return String(value ?? '').replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/**
 * Разбивает запрос на слова. Дефисы сохраняем (например, «iphone-15»),
 * знаки препинания считаем разделителями, дубликаты убираем.
 */
export function normalizeSearchTerms(search, { minLength = 2, maxTerms = 5 } = {}) {
  const raw = String(search ?? '')
    .toLowerCase()
    // «б/у», «б.у.», «б / у» → «бу»: иначе слэш/точка разбивали запрос на
    // односимвольные токены, которые отбрасывались, и поиск терял «б/у».
    .replace(/(^|[^а-яё])б\s*[\/.]\s*у(?=[^а-яё]|$)/g, '$1 бу ')
    .replace(/[^\p{L}\p{N}\-]+/gu, ' ')
    .trim();
  if (!raw) return [];
  const min = Math.max(1, Math.min(10, Number(minLength) || 2));
  const seen = new Set();
  const terms = [];
  for (const token of raw.split(/\s+/)) {
    if (!token) continue;
    // Короткие слова («в», «на», «15») не отбрасываем полностью, если это цифры,
    // но ограничение из настроек применяем только к буквенным токенам.
    if (token.length < min && !/^\d+$/.test(token)) continue;
    if (seen.has(token)) continue;
    seen.add(token);
    terms.push(token);
    if (terms.length >= maxTerms) break;
  }
  return terms;
}

/**
 * Приводит настройку синонимов к объекту { ключ: [значения] }.
 * Поддерживает JSON-объект (из БД) и текстовый формат:
 *   телефон = смартфон, мобильник
 *   авто = машина
 */
export function parseSynonyms(raw) {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const out = {};
    for (const [key, value] of Object.entries(raw)) {
      const k = String(key ?? '').trim().toLowerCase();
      if (!k) continue;
      const values = (Array.isArray(value) ? value : String(value).split(','))
        .map((v) => String(v ?? '').trim().toLowerCase())
        .filter(Boolean);
      if (values.length) out[k] = [...new Set(values)];
    }
    return out;
  }
  const out = {};
  for (const line of String(raw).split(/\r?\n/)) {
    const [left, right] = line.split('=');
    const key = String(left ?? '').trim().toLowerCase();
    if (!key || !right) continue;
    const values = right
      .split(',')
      .map((v) => v.trim().toLowerCase())
      .filter(Boolean);
    if (values.length) out[key] = [...new Set(values)];
  }
  return out;
}

/** Обратное представление для админки: объект -> текст «ключ = значение, ...». */
export function stringifySynonyms(synonyms) {
  const obj = parseSynonyms(synonyms);
  return Object.entries(obj)
    .map(([key, values]) => `${key} = ${values.join(', ')}`)
    .join('\n');
}

/**
 * Расширяет слово синонимами в обе стороны: «телефон» -> [телефон, смартфон],
 * «смартфон» -> [смартфон, телефон].
 */
export function expandTerm(term, synonyms = {}) {
  const base = String(term ?? '').toLowerCase();
  if (!base) return [];
  const result = new Set([base]);
  for (const [key, values] of Object.entries(synonyms)) {
    const list = [key, ...values];
    if (list.includes(base)) {
      for (const item of list) result.add(item);
    }
  }
  return [...result].slice(0, 6);
}
