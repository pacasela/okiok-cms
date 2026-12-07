/**
 * Единый слой классификации OkiOk.
 *
 * Один и тот же набор определений (category_filters) и справочников
 * (catalog_dicts / catalog_dict_items) обслуживает:
 *   - мастер публикации,
 * - валидацию и сохранение характеристик,
 * - поиск и фильтры каталога,
 * - карточки объявлений,
 * - административный конструктор.
 *
 * Никаких «вторых» наборов полей для поиска не существует.
 */
import pool from '../db.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import cache, { TTL } from '../cache.js';
import { getScenarioForCategory, invalidateScenarioCache } from './scenario.js';
import { applyFieldRules } from './scenarioShared.js';
import {
  normalizeVin,
  normalizeStateNumber,
  normalizeDate,
  asArray,
  optionValues,
  isFieldVisible,
  maskSensitive,
} from './classificationShared.js';

// Публичный API этих чистых функций сохраняем: другие модули и тесты
// импортируют их отсюда. Реальная реализация живёт в classificationShared.js
// и не тянет за собой БД/кэш — её можно тестировать в node --test.
export { isFieldVisible, maskSensitive };

// Ключ шифрования VIN/госномеров. Раньше использовался публичный fallback
// из репозитория — данные шифровались бы константой, известной всем. Теперь:
//  1) явный SENSITIVE_ENCRYPTION_KEY из env (рекомендуемый путь);
//  2) иначе локальный файл server/.sensitive-key с режимом 0600, создаётся
//     один раз при первом запуске (fail-closed: без ключа шифрование недоступно,
//     но сам сервер при этом не падает);
//  3) если и файл недоступен — бросаем ошибку при первом обращении к ключу.
const KEY_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), '.sensitive-key');

function loadSensitiveKey() {
  const fromEnv = process.env.SENSITIVE_ENCRYPTION_KEY;
  if (fromEnv && fromEnv.length >= 32) return fromEnv;
  if (fromEnv) {
    console.error('[classification] SENSITIVE_ENCRYPTION_KEY короче 32 символов — ignored');
  }

  try {
    if (fs.existsSync(KEY_PATH)) {
      const saved = fs.readFileSync(KEY_PATH, 'utf8').trim();
      if (saved.length >= 32) {
        try {
          fs.chmodSync(KEY_PATH, 0o600);
        } catch {
          /* best effort */
        }
        return saved;
      }
    }
  } catch (e) {
    console.error('[classification] не удалось прочитать локальный ключ:', e.message);
  }

  const generated = crypto.randomBytes(32).toString('hex');
  try {
    fs.writeFileSync(KEY_PATH, `${generated}\n`, { mode: 0o600, flag: 'wx' });
    fs.chmodSync(KEY_PATH, 0o600);
    console.warn(
      '[classification] SENSITIVE_ENCRYPTION_KEY не задан — создан локальный ключ ' +
        `${KEY_PATH} (0600). Добавьте файл в .gitignore и перенесите ключ в env.`
    );
    return generated;
  } catch (e) {
    // Возможна гонка двух процессов: другой уже создал файл.
    try {
      const saved = fs.readFileSync(KEY_PATH, 'utf8').trim();
      if (saved.length >= 32) return saved;
    } catch {
      /* ignore */
    }
    throw new Error(
      'SENSITIVE_ENCRYPTION_KEY не задан и не удалось создать локальный ключ: ' + e.message
    );
  }
}

const SENSITIVE_KEY = loadSensitiveKey();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class AttributeValidationError extends Error {
  constructor(errors) {
    super('Некорректные характеристики объявления');
    this.status = 400;
    this.errors = errors;
  }
}

const BASE_ATTRIBUTE_COLUMNS = `id, category_id, key, label, type, options, unit, placeholder,
  min_value, max_value, is_required, is_filterable, show_in_form, show_in_card,
  is_sortable, depends_on, is_archived, sensitive_kind, scope, is_system, dict_id`;
// Миграция 076 добавляет метаданные сценария. Выбор набора колонок кэшируется
// отдельно от строк: раньше ошибка 42703 навсегда портила модульную переменную,
// и после применения миграции без рестарта поля сценария оставались пустыми.
const SCENARIO_ATTRIBUTE_COLUMNS = `${BASE_ATTRIBUTE_COLUMNS},
  field_group, step_id, preview_slot, card_priority, show_in_preview,
  visibility_condition, validation_rules, default_value`;
const ATTRIBUTE_COLUMNS_CACHE_KEY = 'attrs:columns';

function buildAttributeSql(columns, subtree, includeArchived) {
  if (!subtree) {
    return `SELECT ${columns} FROM category_filters
       WHERE category_id = $1 ${includeArchived ? '' : 'AND is_archived = false'}
       ORDER BY sort_order, label`;
  }
  // subtree=true: собственные поля, поля подкатегорий и поля предков,
  // у которых scope='subtree' (наследование вниз по дереву).
  return `SELECT ${columns} FROM category_filters
     WHERE ${includeArchived ? 'true' : 'is_archived = false'}
       AND (
         category_id = $1
         OR category_id IN (
           WITH RECURSIVE tree AS (
             SELECT id FROM categories WHERE id = $1
             UNION ALL
             SELECT c.id FROM categories c JOIN tree t ON c.parent_id = t.id
           ) SELECT id FROM tree
         )
         OR (
           scope = 'subtree'
           AND category_id IN (
             WITH RECURSIVE ancestors AS (
               SELECT parent_id AS id FROM categories WHERE id = $1
               UNION ALL
               SELECT c.parent_id FROM categories c
                 JOIN ancestors a ON c.id = a.id
               WHERE c.parent_id IS NOT NULL
             )
             SELECT id FROM ancestors WHERE id IS NOT NULL
           )
         )
       )
     ORDER BY sort_order, label`;
}

function isMissingColumnError(e) {
  return !!e && (e.code === '42703' || /column .*does not exist/i.test(String(e?.message)));
}

/** Возвращает определения характеристик категории (и, опционально, её поддерева). */
export async function getAttributeDefinitions(categoryId, { subtree = false, includeArchived = false, db = pool } = {}) {
  if (!categoryId) return [];
  const cacheKey = `attrs:${categoryId}:${subtree ? 'tree' : 'self'}:${includeArchived ? 'all' : 'active'}`;
  const cached = cache.get(cacheKey);
  if (cached) return cached;
  const columns = cache.get(ATTRIBUTE_COLUMNS_CACHE_KEY) ?? SCENARIO_ATTRIBUTE_COLUMNS;
  let rows;
  try {
    ({ rows } = await db.query(buildAttributeSql(columns, subtree, includeArchived), [categoryId]));
  } catch (e) {
    // Колонок миграции 076 ещё нет — работаем на базовом наборе (старые БД).
    if (!isMissingColumnError(e)) throw e;
    cache.set(ATTRIBUTE_COLUMNS_CACHE_KEY, BASE_ATTRIBUTE_COLUMNS, TTL.LONG);
    ({ rows } = await db.query(buildAttributeSql(BASE_ATTRIBUTE_COLUMNS, subtree, includeArchived), [categoryId]));
  }
  cache.set(cacheKey, rows, TTL.MEDIUM);
  return rows;
}

export function invalidateClassificationCache() {
  for (const key of [...cache.store.keys()]) {
    if (key.startsWith('attrs:') || key.startsWith('dict:') || key === 'categories:tree') cache.del(key);
  }
  invalidateScenarioCache();
}

/** Карта определений по ключу — используется и мастером, и поиском. */
export async function getAttributeMap(categoryId, options = {}) {
  const defs = await getAttributeDefinitions(categoryId, options);
  return new Map(defs.map((d) => [d.key, d]));
}

/** Справочник по стабильному ключу. */
export async function getDictByKey(key, db = pool) {
  const cacheKey = `dict:meta:${key}`;
  const cached = cache.get(cacheKey);
  if (cached) return cached;
  const { rows } = await db.query(
    `SELECT id, key, name, entity_kind, category_id, is_global FROM catalog_dicts
     WHERE key = $1 AND is_archived = false ORDER BY (category_id IS NULL) DESC, id LIMIT 1`,
    [key]
  );
  const dict = rows[0] ?? null;
  cache.set(cacheKey, dict, TTL.LONG);
  return dict;
}

/** Ленивая загрузка элементов справочника: только корни или дети одного родителя. */
export async function getDictItems({ dictKey, dictId, parentId = null, search = '', limit = 50, offset = 0, db = pool }) {
  let resolvedId = dictId;
  if (!resolvedId && dictKey) {
    const dict = await getDictByKey(dictKey, db);
    resolvedId = dict?.id ?? null;
  }
  if (!resolvedId) return { items: [], total: 0 };
  const safeLimit = Math.min(200, Math.max(1, Number(limit) || 50));
  const safeOffset = Math.max(0, Number(offset) || 0);
  const params = [resolvedId];
  let where = 'i.dict_id = $1 AND i.is_archived = false';
  if (parentId) {
    params.push(parentId);
    where += ` AND i.parent_id = $${params.length}`;
  } else {
    where += ' AND i.parent_id IS NULL';
  }
  if (search) {
    params.push(`%${String(search).slice(0, 100)}%`);
    where += ` AND (i.name ILIKE $${params.length} OR i.code ILIKE $${params.length} OR i.aliases::text ILIKE $${params.length})`;
  }
  const { rows } = await db.query(
    `SELECT i.id, i.dict_id, i.parent_id, i.name, i.slug, i.code, i.aliases, i.meta, i.sort_order
     FROM catalog_dict_items i WHERE ${where}
     ORDER BY i.sort_order, i.name LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, safeLimit, safeOffset]
  );
  const count = await db.query(
    `SELECT count(*)::int AS total FROM catalog_dict_items i WHERE ${where}`, params
  );
  return { items: rows, total: count.rows[0]?.total ?? 0 };
}

/** Все потомки выбранных элементов справочника (включая сами элементы). */
export async function getDictItemDescendants(ids, db = pool) {
  const clean = [...new Set((ids || []).filter((id) => UUID_RE.test(String(id))))];
  if (!clean.length) return [];
  const { rows } = await db.query(
    `WITH RECURSIVE tree AS (
       SELECT id FROM catalog_dict_items WHERE id = ANY($1::uuid[])
       UNION ALL
       SELECT i.id FROM catalog_dict_items i JOIN tree t ON i.parent_id = t.id
       WHERE i.is_archived = false
     ) SELECT id FROM tree`,
    [clean]
  );
  return rows.map((r) => r.id);
}

/** Пакетная загрузка названий элементов справочника (без N+1). */
export async function getDictItemsByIds(ids, db = pool) {
  const clean = [...new Set((ids || []).filter((id) => UUID_RE.test(String(id))))];
  if (!clean.length) return new Map();
  const { rows } = await db.query(
    `SELECT id, dict_id, parent_id, name, slug, code FROM catalog_dict_items WHERE id = ANY($1::uuid[])`,
    [clean]
  );
  return new Map(rows.map((r) => [r.id, r]));
}

/**
 * Пакетное разрешение значений одного справочника: ОДИН запрос на все
 * выбранные значения поля вместо одного запроса на каждое значение (N+1).
 * Возвращает Map raw → { item } | { error }.
 */
async function resolveDictionaryValues(def, rawValues, db) {
  const raws = [...new Set(rawValues.map((v) => String(v ?? '').trim()).filter(Boolean))];
  const result = new Map();
  if (!raws.length || !def.dict_id) {
    for (const raw of raws) result.set(raw, { error: 'Поле не связано со справочником' });
    return result;
  }
  const { rows } = await db.query(
    `SELECT v.value AS raw, i.id, i.name, i.slug, i.code, i.aliases, i.dict_id, i.parent_id
     FROM unnest($2::text[]) AS v(value)
     JOIN catalog_dict_items i
       ON i.is_archived = false AND i.dict_id = $1
      AND (i.id::text = v.value
           OR lower(i.code) = lower(v.value)
           OR lower(i.slug) = lower(v.value)
           OR lower(i.name) = lower(v.value)
           OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(i.aliases) a WHERE lower(a) = lower(v.value)))`,
    [def.dict_id, raws]
  );
  const grouped = new Map();
  for (const row of rows) {
    if (!grouped.has(row.raw)) grouped.set(row.raw, []);
    grouped.get(row.raw).push(row);
  }
  for (const raw of raws) {
    const matches = grouped.get(raw) ?? [];
    if (!matches.length) {
      result.set(raw, { error: `Значение «${raw}» не найдено в справочнике` });
      continue;
    }
    if (matches.length > 1) {
      const lower = raw.toLowerCase();
      const exact = matches.filter((i) =>
        i.id === raw || String(i.code ?? '').toLowerCase() === lower || String(i.slug).toLowerCase() === lower
      );
      if (exact.length !== 1) {
        result.set(raw, { error: `Неоднозначное значение «${raw}» — выберите из списка` });
        continue;
      }
      result.set(raw, { item: exact[0] });
      continue;
    }
    result.set(raw, { item: matches[0] });
  }
  return result;
}

/** dictionaries by id → key, чтобы резолвер мог работать и без dict_key. */
async function loadDictKeys(db) {
  const { rows } = await db.query('SELECT id, key FROM catalog_dicts');
  return new Map(rows.map((r) => [r.id, r.key]));
}

/**
 * Идентификаторы выбранных родительских значений для зависимого справочника.
 * Правила с фиксированным `value` — это условие видимости, а не иерархия,
 * поэтому они сюда не входят. Возвращает false (нет зависимостей), null
 * (родитель не выбран/не найден) или Set допустимых ID родителя.
 */
async function dependentParentIds(def, input, defsByKey, db) {
  const rules = (Array.isArray(def.depends_on) ? def.depends_on : [])
    .filter((r) => r && r.key && (r.value === undefined || r.value === null || r.value === ''));
  if (!rules.length) return false;
  const ids = new Set();
  for (const rule of rules) {
    const raws = asArray(input[rule.key]).map((v) => String(v ?? '').trim()).filter(Boolean);
    if (!raws.length) return null;
    const parentDef = defsByKey.get(rule.key);
    for (const raw of raws) {
      if (UUID_RE.test(raw)) {
        ids.add(raw);
        continue;
      }
      if (parentDef?.dict_id) {
        const resolved = await resolveDictionaryValues(parentDef, [raw], db);
        const found = resolved.get(raw)?.item;
        if (found) ids.add(found.id);
      }
    }
  }
  return ids.size ? ids : null;
}

/**
 * Проверяет и нормализует значения характеристик.
 * Возвращает строки для listing_filter_values и защищённые значения.
 */
export async function validateAttributes(input, defs, { db = pool } = {}) {
  const errors = [];
  const normalized = [];
  const sensitive = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { normalized, sensitive, errors };
  }
  const dictKeys = await loadDictKeys(db);
  const defsByKey = new Map(defs.filter((d) => d && d.key).map((d) => [d.key, d]));
  const valuesForVisibility = {};

  for (const def of defs) {
    if (def.is_archived) continue;
    const defWithKey = { ...def, dict_key: dictKeys.get(def.dict_id) ?? null };
    if (!isFieldVisible(defWithKey, input)) continue;
    const raw = input[def.key];
    const list = asArray(raw);
    valuesForVisibility[def.key] = list;

    if (def.is_required && !list.length) {
      errors.push({ key: def.key, message: `Заполните поле «${def.label}»` });
      continue;
    }
    if (!list.length) continue;

    if (def.sensitive_kind) {
      const s = String(list[0]);
      const fixed = def.sensitive_kind === 'vin' ? normalizeVin(s) : normalizeStateNumber(s);
      if (!fixed) {
        errors.push({ key: def.key, message: `Неверный формат поля «${def.label}»` });
        continue;
      }
      sensitive.push({ attribute_id: def.id, value: fixed });
      continue;
    }

    if (def.type === 'dictionary') {
      if (!def.dict_id) {
        errors.push({ key: def.key, message: `Поле «${def.label}» не связано со справочником` });
        continue;
      }
      const parentIds = await dependentParentIds(def, input, defsByKey, db);
      if (parentIds === null) {
        errors.push({ key: def.key, message: `Выберите родительское значение для «${def.label}»` });
        continue;
      }
      const resolvedMap = await resolveDictionaryValues(defWithKey, list, db);
      for (const item of list) {
        const resolved = resolvedMap.get(String(item).trim());
        if (resolved?.error) {
          errors.push({ key: def.key, message: resolved.error });
          continue;
        }
        const found = resolved?.item;
        if (!found) continue;
        if (def.dict_id && found.dict_id !== def.dict_id) {
          errors.push({ key: def.key, message: `Значение не относится к справочнику «${def.label}»` });
          continue;
        }
        if (parentIds && !parentIds.has(String(found.parent_id))) {
          errors.push({ key: def.key, message: `Значение «${def.label}» не относится к выбранному родителю` });
          continue;
        }
        normalized.push({
          attribute_id: def.id, dict_item_id: found.id,
          value_text: found.name, value_number: null,
          value_min: null, value_max: null, value_boolean: null,
        });
      }
      continue;
    }

    if (def.type === 'range') {
      let min = null;
      let max = null;
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        min = raw.min === '' || raw.min == null ? null : Number(raw.min);
        max = raw.max === '' || raw.max == null ? null : Number(raw.max);
      } else if (Array.isArray(raw) && raw.length === 2) {
        min = raw[0] === '' ? null : Number(raw[0]);
        max = raw[1] === '' ? null : Number(raw[1]);
      } else if (list.length === 1 && String(list[0]).includes(':')) {
        const [a, b] = String(list[0]).split(':');
        min = Number(a); max = Number(b);
      } else {
        min = Number(list[0]);
      }
      if (min != null && !Number.isFinite(min)) { errors.push({ key: def.key, message: `Неверное значение «${def.label}»` }); continue; }
      if (max != null && !Number.isFinite(max)) { errors.push({ key: def.key, message: `Неверное значение «${def.label}»` }); continue; }
      if (min != null && max != null && min > max) { errors.push({ key: def.key, message: `Начало диапазона больше конца в поле «${def.label}»` }); continue; }
      if (def.min_value != null && min != null && min < Number(def.min_value)) { errors.push({ key: def.key, message: `Значение «${def.label}» меньше допустимого` }); continue; }
      if (def.max_value != null && max != null && max > Number(def.max_value)) { errors.push({ key: def.key, message: `Значение «${def.label}» больше допустимого` }); continue; }
      if (min == null && max == null) continue;
      normalized.push({
        attribute_id: def.id, dict_item_id: null,
        value_text: null, value_number: min ?? max,
        value_min: min, value_max: max, value_boolean: null,
      });
      continue;
    }

    if (def.type === 'number') {
      const n = Number(list[0]);
      if (!Number.isFinite(n)) { errors.push({ key: def.key, message: `Неверное число в поле «${def.label}»` }); continue; }
      if (def.min_value != null && n < Number(def.min_value)) { errors.push({ key: def.key, message: `Значение «${def.label}» меньше допустимого` }); continue; }
      if (def.max_value != null && n > Number(def.max_value)) { errors.push({ key: def.key, message: `Значение «${def.label}» больше допустимого` }); continue; }
      normalized.push({
        attribute_id: def.id, dict_item_id: null, value_text: null,
        value_number: n, value_min: null, value_max: null, value_boolean: null,
      });
      continue;
    }

    if (def.type === 'checkbox' || def.type === 'switch') {
      const bool = raw === true || String(raw).toLowerCase() === 'true' || raw === 1 || raw === '1';
      normalized.push({
        attribute_id: def.id, dict_item_id: null, value_text: bool ? 'true' : 'false',
        value_number: null, value_min: null, value_max: null, value_boolean: bool,
      });
      continue;
    }

    // Структурированные значения сценария храним JSON-строкой в value_text:
    // listing_filter_values остаётся единым хранилищем без новых таблиц.
    if (def.type === 'address' || def.type === 'coordinates') {
      const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
      if (!obj) { errors.push({ key: def.key, message: `Неверное значение поля «${def.label}»` }); continue; }
      const clean = {};
      for (const [k, v] of Object.entries(obj)) {
        if (v === null || v === undefined || v === '') continue;
        clean[k] = v;
      }
      if (!Object.keys(clean).length) { errors.push({ key: def.key, message: `Заполните поле «${def.label}»` }); continue; }
      normalized.push({
        attribute_id: def.id, dict_item_id: null, value_text: JSON.stringify(clean),
        value_number: null, value_min: null, value_max: null, value_boolean: null,
      });
      continue;
    }

    if (def.type === 'date') {
      const d = normalizeDate(list[0]);
      if (!d) { errors.push({ key: def.key, message: `Неверная дата в поле «${def.label}»` }); continue; }
      normalized.push({
        attribute_id: def.id, dict_item_id: null, value_text: d,
        value_number: null, value_min: null, value_max: null, value_boolean: null,
      });
      continue;
    }

    if (def.type === 'select' || def.type === 'multiselect' || def.type === 'color') {
      const allowed = optionValues(def);
      for (const v of list) {
        const s = String(v).trim();
        if (allowed.length && !allowed.some((o) => o.toLowerCase() === s.toLowerCase())) {
          errors.push({ key: def.key, message: `Недопустимое значение «${s}» в поле «${def.label}»` });
          continue;
        }
        normalized.push({
          attribute_id: def.id, dict_item_id: null, value_text: s,
          value_number: null, value_min: null, value_max: null, value_boolean: null,
        });
      }
      continue;
    }

    // text
    for (const v of list) {
      const s = String(v).trim();
      if (!s) continue;
      if (s.length > 500) { errors.push({ key: def.key, message: `Слишком длинное значение в поле «${def.label}»` }); continue; }
      normalized.push({
        attribute_id: def.id, dict_item_id: null, value_text: s,
        value_number: null, value_min: null, value_max: null, value_boolean: null,
      });
    }
  }

  return { normalized, sensitive, errors };
}

/** Запись характеристик объявления в транзакции. */
export async function saveListingAttributes(
  listingId,
  categoryId,
  input,
  { db = pool, strict = false, scenarioKey = null, scenarioVersion = null } = {}
) {
  let defs = await getAttributeDefinitions(categoryId, { db });
  // Валидация обязательна на той же схеме, что и мастер: field_rules сценария
  // могут менять required, unit, validation_rules и visibility_condition.
  try {
    const scenario = await getScenarioForCategory(categoryId, {
      db,
      scenarioKey: scenarioKey ?? undefined,
      version: scenarioVersion ?? undefined,
    });
    if (scenario?.field_rules) defs = applyFieldRules(defs, scenario.field_rules);
  } catch {
    // До миграции 076 сценариев нет — остаётся legacy-схема category_filters.
  }
  const { normalized, sensitive, errors } = await validateAttributes(input, defs, { db });
  if (errors.length && strict) throw new AttributeValidationError(errors);

  await db.query('DELETE FROM listing_filter_values WHERE listing_id = $1', [listingId]);
  await db.query('DELETE FROM listing_sensitive_values WHERE listing_id = $1', [listingId]);

  // Убираем дубли (мультивыбор мог прислать одно значение дважды).
  const seen = new Set();
  const rows = normalized.filter((v) => {
    const k = [v.attribute_id, v.dict_item_id ?? '', v.value_text ?? '',
      v.value_number ?? '', v.value_min ?? '', v.value_max ?? '', v.value_boolean ?? ''].join('|');
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  const cols = 'listing_id, filter_id, dict_item_id, value_text, value_number, value_min, value_max, value_boolean';
  const CHUNK = 200;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const part = rows.slice(i, i + CHUNK);
    const tuples = part.map((_, idx) => {
      const b = idx * 8;
      return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6},$${b + 7},$${b + 8})`;
    }).join(', ');
    const flat = part.flatMap((v) => [listingId, v.attribute_id, v.dict_item_id, v.value_text,
      v.value_number, v.value_min, v.value_max, v.value_boolean]);
    await db.query(`INSERT INTO listing_filter_values (${cols}) VALUES ${tuples}`, flat);
  }

  if (sensitive.length) {
    // Один запрос на все защищённые поля (без N+1). unnest разворачивает
    // массивы в строки, шифрование и digest считаются в SQL.
    const attrIds = sensitive.map((s) => s.attribute_id);
    const values = sensitive.map((s) => s.value);
    await db.query(
      `INSERT INTO listing_sensitive_values (listing_id, attribute_id, cipher, digest)
       SELECT $1, a.attribute_id, pgp_sym_encrypt(a.value, $2), encode(digest(a.value, 'sha256'), 'hex')
       FROM unnest($3::uuid[], $4::text[]) AS a(attribute_id, value)
       ON CONFLICT (listing_id, attribute_id) DO UPDATE SET
         cipher = EXCLUDED.cipher, digest = EXCLUDED.digest, updated_at = NOW()`,
      [listingId, SENSITIVE_KEY, attrIds, values]
    );
  }
  return { warnings: errors };
}

/** Догрузка характеристик: значения одним запросом, сценарии — по кэшу ключей. */
export async function attachListingAttributes(
  rows,
  { includeHidden = false, revealSensitive = false, db = pool } = {}
) {
  if (!Array.isArray(rows) || !rows.length) return rows;
  const ids = rows.map((r) => r.id);
  const baseCols = `fv.listing_id, fv.filter_id, fv.dict_item_id, fv.value_text, fv.value_number,
            fv.value_min, fv.value_max, fv.value_boolean,
            cf.key, cf.label, cf.type, cf.unit, cf.options, cf.show_in_card, cf.is_sortable,
            item.name AS dict_name, item.code AS dict_code, item.parent_id AS dict_parent_id`;
  const detailCols = `${baseCols}, cf.card_priority, cf.show_in_preview, cf.preview_slot`;
  const sql = (cols) => `SELECT ${cols}
     FROM listing_filter_values fv
     JOIN category_filters cf ON cf.id = fv.filter_id
     LEFT JOIN catalog_dict_items item ON item.id = fv.dict_item_id
     WHERE fv.listing_id = ANY($1::uuid[])
     ORDER BY cf.sort_order, cf.label`;
  let values;
  try {
    ({ rows: values } = await db.query(sql(detailCols), [ids]));
  } catch (e) {
    // До миграции 076 этих колонок нет — карточки работают по legacy-флагам.
    if (!isMissingColumnError(e)) throw e;
    ({ rows: values } = await db.query(sql(baseCols), [ids]));
  }

  const rowById = new Map(rows.map((r) => [String(r.id), r]));
  const configCache = new Map();
  const configKey = (row) => [
    row?.category_id ?? '', row?.scenario_key ?? '', row?.scenario_version ?? '',
  ].join('|');
  const configFor = async (row) => {
    const key = configKey(row);
    if (!configCache.has(key)) {
      let config = { keys: null, rules: {} };
      if (row?.category_id) {
        try {
          const scenario = await getScenarioForCategory(row.category_id, {
            db,
            scenarioKey: row.scenario_key ?? undefined,
            version: row.scenario_version ?? undefined,
          });
          config = {
            keys: scenario?.card_fields?.length ? scenario.card_fields : null,
            rules: scenario?.field_rules ?? {},
          };
        } catch {
          // До миграции 076 сценариев нет — используется show_in_card.
        }
      }
      configCache.set(key, config);
    }
    return configCache.get(key);
  };

  const byListing = new Map();
  for (const v of values) {
    const ownerRow = rowById.get(String(v.listing_id));
    const config = await configFor(ownerRow);
    const rule = config.rules[v.key] ?? {};
    const showInCard = typeof rule.show_in_card === 'boolean' ? rule.show_in_card : v.show_in_card;
    const showInPreview = typeof rule.show_in_preview === 'boolean'
      ? rule.show_in_preview : v.show_in_preview;
    const previewSlot = rule.preview_slot || v.preview_slot || null;
    const priority = Number.isFinite(Number(rule.card_priority))
      ? Number(rule.card_priority)
      : (v.card_priority == null ? 999 : Number(v.card_priority));
    if (!byListing.has(v.listing_id)) byListing.set(v.listing_id, []);
    let valueLabel = v.value_text;
    let rawValue = v.dict_item_id ?? v.value_text ?? v.value_number ?? v.value_min ?? v.value_max ?? v.value_boolean;
    if ((v.type === 'address' || v.type === 'coordinates') && typeof v.value_text === 'string') {
      try {
        const parsed = JSON.parse(v.value_text);
        if (parsed && typeof parsed === 'object') {
          rawValue = parsed;
          valueLabel = v.type === 'address'
            ? [parsed.city, parsed.street, parsed.house].filter(Boolean).join(', ')
            : `${parsed.lat ?? ''}, ${parsed.lng ?? ''}`.trim();
        }
      } catch { /* не JSON — отдаём как есть */ }
    }
    if (v.dict_name) valueLabel = v.dict_name;
    else if (v.value_text != null && Array.isArray(v.options)) {
      const opt = v.options.find((o) => String(o.value) === String(v.value_text));
      if (opt?.label) valueLabel = opt.label;
    }
    if (v.value_min != null || v.value_max != null) {
      valueLabel = `${v.value_min ?? ''}–${v.value_max ?? ''}`.trim();
    } else if (v.value_number != null) valueLabel = String(v.value_number);
    else if (v.value_boolean != null) valueLabel = v.value_boolean ? 'Да' : 'Нет';
    const entry = {
      id: v.filter_id,
      key: v.key,
      label: v.label,
      type: v.type,
      unit: v.unit,
      value: rawValue,
      value_label: valueLabel,
      min: v.value_min == null ? null : Number(v.value_min),
      max: v.value_max == null ? null : Number(v.value_max),
      dict_item_id: v.dict_item_id ?? null,
      dict_name: v.dict_name ?? null,
      dict_code: v.dict_code ?? null,
      show_in_card: showInCard,
      show_in_preview: showInPreview,
      preview_slot: previewSlot,
      card_priority: priority,
      is_sortable: v.is_sortable,
    };
    if (includeHidden || (config.keys ? config.keys.includes(v.key) : showInCard)) {
      byListing.get(v.listing_id).push(entry);
    }
  }

  for (const [listingId, entries] of byListing) {
    const config = await configFor(rowById.get(String(listingId)));
    entries.sort((a, b) => {
      if (config.keys?.length) {
        const ai = config.keys.indexOf(a.key);
        const bi = config.keys.indexOf(b.key);
        if (ai !== bi) return (ai < 0 ? 9999 : ai) - (bi < 0 ? 9999 : bi);
      }
      return (a.card_priority ?? 999) - (b.card_priority ?? 999);
    });
  }

  // Защищённые поля: расшифровываем только для внутреннего просмотра,
  // наружу отдаём всегда замаскированное значение.
  // Защищённые поля: один запрос на всю выдачу (без N+1).
  // Владелец/админ получают расшифрованное значение; остальным отдаём
  // только заглушку — расшифровка вообще не выполняется.
  const { rows: secure } = await pool.query(
    `SELECT sv.listing_id, cf.key, cf.label, cf.sensitive_kind,
            ${revealSensitive ? 'pgp_sym_decrypt(sv.cipher, $2)' : 'NULL::text'} AS value
     FROM listing_sensitive_values sv JOIN category_filters cf ON cf.id = sv.attribute_id
     WHERE sv.listing_id = ANY($1::uuid[])`,
    revealSensitive ? [ids, SENSITIVE_KEY] : [ids]
  );
  const secureByListing = new Map();
  for (const s of secure) {
    if (!secureByListing.has(s.listing_id)) secureByListing.set(s.listing_id, {});
    secureByListing.get(s.listing_id)[s.key] = {
      label: s.label,
      value: s.value ?? (s.sensitive_kind === 'vin' ? '•••••••••••••••••' : '••••••••'),
      masked: !s.value,
    };
  }

  for (const r of rows) {
    r.filters = byListing.get(r.id) ?? [];
    const secret = secureByListing.get(r.id);
    if (secret && Object.keys(secret).length) r.sensitive = secret;
  }
  return rows;
}

function preferredDefinition(defs, categoryId) {
  if (!categoryId) return defs[0];
  return defs.find((d) => String(d.category_id) === String(categoryId))
    ?? defs.find((d) => d.scope === 'subtree')
    ?? defs[0];
}

/**
 * Разрешает пользовательские значения фильтров в идентификаторы справочника.
 * Результат используется синхронным построителем SQL в listings.js.
 *
 * Ключи фильтруются по категории: раньше любой filters[любой_ключ] превращался
 * в SQL-условие, даже если поле относилось к другой категории или было скрытым.
 */
export async function resolveSearchFilters(
  filters,
  { db = pool, categoryId = null, categoryRef = null } = {}
) {
  const resolved = {};
  if (!filters || typeof filters !== 'object' || Array.isArray(filters)) return resolved;

  let catId = categoryId;
  if (!catId && categoryRef) {
    try {
      const { rows } = await db.query(
        'SELECT id FROM categories WHERE slug = $1 OR id::text = $1 LIMIT 1',
        [String(categoryRef)]
      );
      catId = rows[0]?.id ?? null;
    } catch {
      // Старая БД без categories — работаем с глобальным whitelist ниже.
    }
  }

  const columns = `id, category_id, key, type, dict_id, sensitive_kind, scope`;
  const publicWhere = `is_archived = false AND is_filterable = true
    AND sensitive_kind IS NULL AND type NOT IN ('vin','state_number')`;
  const scopeWhere = catId
    ? ` AND (
        category_id = $1
        OR category_id IN (
          WITH RECURSIVE tree AS (
            SELECT id FROM categories WHERE id = $1
            UNION ALL
            SELECT c.id FROM categories c JOIN tree t ON c.parent_id = t.id
          ) SELECT id FROM tree
        )
        OR (
          scope = 'subtree'
          AND category_id IN (
            WITH RECURSIVE ancestors AS (
              SELECT parent_id AS id FROM categories WHERE id = $1
              UNION ALL
              SELECT c.parent_id FROM categories c JOIN ancestors a ON c.id = a.id
              WHERE c.parent_id IS NOT NULL
            )
            SELECT id FROM ancestors WHERE id IS NOT NULL
          )
        )
      )`
    : '';
  const { rows: defs } = await db.query(
    `SELECT ${columns} FROM category_filters WHERE ${publicWhere}${scopeWhere}`,
    catId ? [catId] : []
  );
  const byKey = new Map();
  for (const d of defs) {
    if (!d.key) continue;
    if (!byKey.has(d.key)) byKey.set(d.key, []);
    byKey.get(d.key).push(d);
  }

  for (const [rawKey, rawVal] of Object.entries(filters)) {
    const isMin = rawKey.endsWith('_min');
    const isMax = rawKey.endsWith('_max');
    const key = rawKey.replace(/_(min|max)$/, '');
    const defList = byKey.get(key);
    if (!defList?.length) continue; // неизвестный/скрытый ключ в query игнорируем
    const def = preferredDefinition(defList, catId);
    const entry = resolved[key] ?? { texts: [], ids: [], min: null, max: null, bool: null };

    if (isMin || isMax) {
      const num = Number(rawVal);
      if (Number.isFinite(num)) entry[isMin ? 'min' : 'max'] = num;
      resolved[key] = entry;
      continue;
    }

    const values = asArray(rawVal)
      .filter((v) => v !== '' && v !== null && v !== undefined)
      .map((v) => String(v));
    if (!values.length) continue;

    if (def.type === 'checkbox' || def.type === 'switch') {
      entry.bool = values.some((v) => v === 'true' || v === '1' || v === 'on');
      resolved[key] = entry;
      continue;
    }

    if (def.type === 'dictionary' && def.dict_id) {
      const ids = [];
      for (const v of values) {
        if (UUID_RE.test(v)) {
          const { rows } = await db.query(
            `SELECT id FROM catalog_dict_items
             WHERE id = $1::uuid AND dict_id = $2 AND is_archived = false`,
            [v, def.dict_id]
          );
          ids.push(...rows.map((r) => r.id));
        } else {
          const { rows } = await db.query(
            `SELECT id FROM catalog_dict_items
             WHERE dict_id = $1 AND is_archived = false
               AND (lower(code) = lower($2) OR lower(slug) = lower($2) OR lower(name) = lower($2)
                    OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(aliases) a WHERE lower(a) = lower($2)))`,
            [def.dict_id, v]
          );
          ids.push(...rows.map((r) => r.id));
        }
      }
      if (ids.length) entry.ids.push(...await getDictItemDescendants(ids, db));
      else entry.noMatch = true;
    } else {
      // Для справочника текстовые совпадения не нужны — они давали ложные
      // результаты по value_text из другой категории.
      entry.texts.push(...values);
    }
    resolved[key] = entry;
  }
  return resolved;
}
