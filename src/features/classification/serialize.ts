import type {
  AddressValue, AttributeDefinition, AttributeValues, CoordinatesValue,
  FieldValue, ScenarioCondition,
} from './types';

export type FilterApiValue =
  | string | number | boolean | string[]
  | { min?: string; max?: string }
  | AddressValue | CoordinatesValue;

function isRangeObject(value: unknown): value is { min?: string; max?: string } {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && ('min' in value || 'max' in value);
}

/** Значения мастера → payload объявления (диапазоны сохраняются целиком). */
export function toApiFilters(values: AttributeValues, defs: AttributeDefinition[] = []): Record<string, FilterApiValue> {
  const byKey = new Map(defs.map((d) => [d.key, d]));
  const out: Record<string, FilterApiValue> = {};
  for (const [key, raw] of Object.entries(values)) {
    if (raw === undefined || raw === null || raw === '') continue;
    const def = byKey.get(key);
    // Защищённые поля (VIN/госномер) тоже уходят в payload: сервер хранит их
    // отдельной зашифрованной таблицей, но ключ приходит в том же filters-объекте.
    if (def && !def.show_in_form) continue;
    if (Array.isArray(raw)) {
      if (raw.length) out[key] = raw;
      continue;
    }
    if (typeof raw === 'boolean') {
      out[key] = raw; // false тоже передаётся: чекбокс мог быть снят.
      continue;
    }
    if (typeof raw === 'object') {
      if (isRangeObject(raw)) {
        const payload: { min?: string; max?: string } = {};
        if (raw.min !== undefined && raw.min !== '') payload.min = raw.min;
        if (raw.max !== undefined && raw.max !== '') payload.max = raw.max;
        if (Object.keys(payload).length) out[key] = payload;
      } else {
        // Адрес и координаты — структурированные объекты, их сохраняем как есть.
        const structured: Record<string, string> = {};
        for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
          if (v === undefined || v === null || v === '') continue;
          structured[k] = String(v);
        }
        if (Object.keys(structured).length) out[key] = structured as AddressValue | CoordinatesValue;
      }
      continue;
    }
    out[key] = raw;
  }
  return out;
}

/** Значения из API / черновика → значения полей мастера. */
export function fromApiFilters(raw: Record<string, unknown>, defs: AttributeDefinition[] = []): AttributeValues {
  const byKey = new Map(defs.map((d) => [d.key, d]));
  const out: AttributeValues = {};
  for (const [key, value] of Object.entries(raw ?? {})) {
    const def = byKey.get(key);
    if (def?.sensitive_kind) continue;
    if (value === null || value === undefined) continue;
    if (Array.isArray(value)) { out[key] = value.map(String); continue; }
    if (typeof value === 'object') {
      if (isRangeObject(value)) {
        const v = value;
        out[key] = {
          min: v.min == null ? undefined : String(v.min),
          max: v.max == null ? undefined : String(v.max),
        };
      } else {
        const structured: Record<string, string> = {};
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
          if (v === null || v === undefined) continue;
          structured[k] = String(v);
        }
        out[key] = structured as AddressValue | CoordinatesValue;
      }
      continue;
    }
    if (typeof value === 'boolean') { out[key] = value; continue; }
    const s = String(value);
    out[key] = def?.type === 'checkbox' ? (s === 'true') : s;
  }
  return out;
}

/** Значения фильтров → параметры URL (единый формат для поиска и карточек). */
export function toUrlFilters(values: AttributeValues, params: URLSearchParams = new URLSearchParams()): URLSearchParams {
  for (const [key, raw] of Object.entries(values)) {
    if (raw === undefined || raw === null || raw === '') continue;
    // Снятый чекбокс — осознанный фильтр «только без признака», поэтому false
    // должен выжить в URL так же, как true. Раньше он молча терялся.
    if (raw === false) {
      params.append(`filters[${key}]`, 'false');
      continue;
    }
    if (Array.isArray(raw)) {
      for (const v of raw) if (v !== '') params.append(`filters[${key}]`, String(v));
      continue;
    }
    if (typeof raw === 'object') {
      if (isRangeObject(raw)) {
        if (raw.min !== undefined && raw.min !== '') params.append(`filters[${key}_min]`, String(raw.min));
        if (raw.max !== undefined && raw.max !== '') params.append(`filters[${key}_max]`, String(raw.max));
      }
      // Адрес/координаты не участвуют в URL-фильтрах каталога.
      continue;
    }
    params.append(`filters[${key}]`, String(raw));
  }
  return params;
}

/** Параметры URL → значения фильтров, группировка range и multiselect. */
export function fromUrlFilters(params: URLSearchParams): AttributeValues {
  const out: AttributeValues = {};
  for (const [rawKey, value] of params.entries()) {
    const match = /^filters\[([^\]]+)\]$/.exec(rawKey);
    if (!match) continue;
    const key = match[1];
    const isMin = key.endsWith('_min');
    const isMax = key.endsWith('_max');
    const base = key.replace(/_(min|max)$/, '');
    if (isMin || isMax) {
      const range = (out[base] && typeof out[base] === 'object' && !Array.isArray(out[base])
        ? out[base] as { min?: string; max?: string }
        : {});
      range[isMin ? 'min' : 'max'] = value;
      out[base] = range;
      continue;
    }
    const prev = out[base];
    if (prev === undefined) { out[base] = value; continue; }
    if (Array.isArray(prev)) prev.push(value);
    else out[base] = [String(prev), value];
  }
  const asBool = (v: unknown): unknown =>
    v === 'true' ? true : v === 'false' ? false : v;
  for (const key of Object.keys(out)) {
    const value = out[key];
    if (Array.isArray(value)) out[key] = value.map(asBool) as AttributeValues[string];
    else out[key] = asBool(value) as AttributeValues[string];
  }
  return out;
}

export function isEmptyValue(v: FieldValue | undefined): boolean {
  if (v === undefined || v === null || v === '') return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === 'object') {
    if (isRangeObject(v)) return !v.min && !v.max;
    return Object.values(v as Record<string, unknown>).every((x) => x === undefined || x === null || x === '');
  }
  if (typeof v === 'boolean') return false;
  return false;
}

/** Значения поля как плоский массив id/кодов — для проверки зависимостей. */
export function flatValues(v: FieldValue | undefined): string[] {
  if (v === undefined || v === null || v === '') return [];
  if (Array.isArray(v)) return v.map(String).filter(Boolean);
  if (typeof v === 'object') return Object.values(v).map(String).filter(Boolean);
  return [String(v)];
}

/**
 * Вычисление условия сценария. Зеркало серверной evaluateCondition из
 * server/lib/scenarioShared.js — условия ведут себя одинаково на клиенте и
 * сервере.
 */
export function evaluateCondition(condition: ScenarioCondition | undefined, values: AttributeValues): boolean {
  const c = condition as Record<string, unknown> | undefined;
  if (!c || typeof c !== 'object' || !Object.keys(c).length) return true;
  if (Array.isArray(c.all)) return c.all.every((part) => evaluateCondition(part as ScenarioCondition, values));
  if (Array.isArray(c.any)) return c.any.some((part) => evaluateCondition(part as ScenarioCondition, values));
  if (c.not && typeof c.not === 'object') return !evaluateCondition(c.not as ScenarioCondition, values);
  if (typeof c.key !== 'string' || !c.key) return true;

  const raw = values[c.key];
  const list = (Array.isArray(raw) ? raw : [raw]).map((v) => {
    if (v === null || v === undefined) return '';
    if (typeof v === 'object') {
      const obj = v as Record<string, unknown>;
      return String(obj.id ?? obj.value ?? '');
    }
    return String(v);
  });
  const hasValue = list.some((v) => v !== '');
  const op = String(c.op ?? 'eq');
  const expected = c.value;

  if (op === 'eq') {
    if (expected === undefined || expected === null || expected === '') return hasValue;
    return list.some((v) => v.toLowerCase() === String(expected).toLowerCase());
  }
  if (op === 'neq') return !list.some((v) => v.toLowerCase() === String(expected ?? '').toLowerCase());
  if (op === 'in') {
    const wanted = (Array.isArray(expected) ? expected : [expected]).map((v) => String(v).toLowerCase());
    return list.some((v) => wanted.includes(v.toLowerCase()));
  }
  const num = Number(list[0]);
  const target = Number(expected);
  if (!Number.isFinite(num) || !Number.isFinite(target)) return false;
  if (op === 'gt') return num > target;
  if (op === 'gte') return num >= target;
  if (op === 'lt') return num < target;
  if (op === 'lte') return num <= target;
  return true;
}

/**
 * Видимость поля при текущих значениях. Учитывает и legacy-зависимости
 * (depends_on), и условия сценария (visibility_condition).
 */
export function isFieldVisible(
  def: {
    key: string;
    depends_on?: Array<{ key: string; value?: string }>;
    visibility_condition?: ScenarioCondition;
  },
  values: AttributeValues
): boolean {
  if (!evaluateCondition(def.visibility_condition, values)) return false;
  const rules = Array.isArray(def.depends_on) ? def.depends_on : [];
  for (const rule of rules) {
    if (!rule || !rule.key) continue;
    const current = flatValues(values[rule.key]);
    if (!current.length) return false;
    if (rule.value !== undefined && rule.value !== null && rule.value !== '') {
      const expected = String(rule.value).toLowerCase();
      if (!current.some((v) => v.toLowerCase() === expected)) return false;
    }
  }
  return true;
}

/** Родительские ключи поля — нужны, чтобы сбрасывать дочерние при смене родителя. */
export function parentKeys(def: { depends_on?: Array<{ key: string }> }): string[] {
  return (def.depends_on ?? []).map((r) => r.key).filter(Boolean);
}

/**
 * Установка значения с автоматическим сбросом всех зависимых полей.
 * LADA → Granta: при смене марки сбрасываем модель, поколение и модификацию —
 * иначе в фильтре осталось бы значение другой марки.
 */
export function withDependentReset<T extends { key: string; depends_on?: Array<{ key: string }> }>(
  defs: T[],
  values: AttributeValues,
  key: string,
  value: FieldValue | undefined
): AttributeValues {
  if (JSON.stringify(values[key]) === JSON.stringify(value)) return values;
  const children = new Map<string, string[]>();
  for (const def of defs) {
    for (const parent of parentKeys(def)) {
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent)!.push(def.key);
    }
  }
  const next: AttributeValues = { ...values };
  if (value === undefined) delete next[key];
  else next[key] = value;
  const queue = [key];
  const seen = new Set<string>();
  while (queue.length) {
    const current = queue.shift()!;
    for (const child of children.get(current) ?? []) {
      if (seen.has(child)) continue;
      seen.add(child);
      // Удаляем, а не пишем undefined: так значение не попадёт ни в draft,
      // ни в API payload, ни в URL фильтров.
      delete next[child];
      queue.push(child);
    }
  }
  return next;
}
