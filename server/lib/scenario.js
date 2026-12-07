/**
 * Серверный слой сценариев публикации.
 *
 * Разрешение сценария для категории:
 *   1. точная активная версия категории (или версия, на которую ссылается
 *      старое объявление, даже если она уже архивирована);
 *   2. ближайший предок по categories.path, у которого есть активный сценарий
 *      с inherit_parent = true;
 *   3. legacy-сценарий с прежними шестью шагами.
 *
 * Если таблиц сценариев ещё нет (до применения миграции 076), любой запрос
 * возвращает null — роут /schema сам подставит legacy-сценарий.
 */
import pool from '../db.js';
import cache, { TTL } from '../cache.js';
import {
  normalizeScenarioConfig,
  mergeScenarioConfigs,
  legacyFallbackScenario,
  applyFieldRules,
} from './scenarioShared.js';

const CACHE_PREFIX = 'scenario:';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isMissingTable(error) {
  return !!error && (error.code === '42P01' || /relation .*does not exist/i.test(String(error.message)));
}

export function invalidateScenarioCache() {
  for (const key of [...cache.store.keys()]) {
    if (key.startsWith(CACHE_PREFIX)) cache.del(key);
  }
}

/** id предков categories, от ближайшего к корню (сама категория не включается). */
function ancestorIds(path, selfId) {
  if (typeof path !== 'string') return [];
  const self = String(selfId ?? '').toLowerCase();
  const ids = path.split('/')
    .map((v) => v.trim())
    .filter((v) => UUID_RE.test(v) && v.toLowerCase() !== self);
  // path хранится от корня к категории, а наследование идёт от ближайшего предка.
  return [...new Set(ids)].reverse();
}

async function loadScenarioRows(categoryIds, { version, scenarioKey, db, exactCategoryId }) {
  const ids = [...new Set(categoryIds.filter((id) => UUID_RE.test(String(id))))];
  if (!ids.length) return [];
  const params = [ids];
  let sql = `SELECT s.* FROM publication_scenarios s
             WHERE s.category_id = ANY($1::uuid[])`;
  if (version !== undefined && version !== null && version !== '') {
    params.push(Number(version));
    sql += ` AND s.version = $${params.length}`;
  } else {
    sql += ` AND s.status = 'active'`;
  }
  // Старое объявление ссылается на конкретный scenario_key. Если он передан,
  // ограничиваемся им — иначе в категории с несколькими сценариями (продажа,
  // аренда, ипотека) можно случайно открыть другой сценарий той же версии.
  if (scenarioKey) {
    params.push(String(scenarioKey));
    sql += ` AND s.scenario_key = $${params.length}`;
  }
  // Точная категория должна иметь приоритет над предками. Передаём её
  // отдельным параметром: $1 — это массив categoryIds, а не одиночный uuid.
  params.push(exactCategoryId);
  const exactParam = `$${params.length}`;
  sql += ` ORDER BY (s.category_id = ${exactParam}::uuid) DESC, s.is_default DESC, s.version DESC`;
  const { rows } = await db.query(sql, params);
  return rows;
}

async function loadPhotoRules(scenarioIds, db) {
  const ids = [...new Set(scenarioIds.filter((id) => UUID_RE.test(String(id))))];
  if (!ids.length) return [];
  const { rows } = await db.query(
    `SELECT id, scenario_id, rule_key, title, description, tip, is_required,
            is_primary, min_count, max_count, sort_order
     FROM category_photo_rules
     WHERE scenario_id = ANY($1::uuid[]) AND is_archived = false
     ORDER BY sort_order, title`,
    [ids]
  );
  return rows.map((r) => ({
    id: r.rule_key || r.id,
    title: r.title,
    description: r.description,
    tip: r.tip,
    is_required: !!r.is_required,
    is_primary: !!r.is_primary,
    min_count: r.min_count,
    max_count: r.max_count,
    order: r.sort_order,
  }));
}

function scenarioRowToConfig(row) {
  const cfg = normalizeScenarioConfig(row.config, {
    scenario_key: row.scenario_key,
    category_id: row.category_id,
    version: row.version,
  });
  return {
    ...cfg,
    scenario_id: row.scenario_key || cfg.scenario_id,
    db_id: row.id,
    version: row.version,
    title: row.title || cfg.title,
    description: row.description || cfg.description,
    inherit_parent: row.inherit_parent !== false,
  };
}

/**
 * Возвращает сценарий для категории или null, если сценариев нет.
 * @returns {Promise<null | {scenario, steps, groups, field_rules, validation_rules,
 *   photo_rules, preview_sections, card_fields, source, resolved_from}>}
 */
export async function getScenarioForCategory(categoryId, { version, scenarioKey, db = pool, includeArchived = false } = {}) {
  if (!categoryId) return null;
  const cacheKey = `${CACHE_PREFIX}resolve:${categoryId}:${version ?? 'latest'}:${scenarioKey ?? ''}`;
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  let cat;
  try {
    const result = await db.query('SELECT id, path, parent_id FROM categories WHERE id = $1', [categoryId]);
    cat = result.rows[0];
  } catch (e) {
    if (isMissingTable(e)) return null;
    throw e;
  }
  if (!cat) return null;

  const chain = [cat.id, ...ancestorIds(cat.path, cat.id)];
  let rows;
  try {
    rows = await loadScenarioRows(chain, { version, scenarioKey, db, exactCategoryId: cat.id });
  } catch (e) {
    if (isMissingTable(e)) return null;
    throw e;
  }
  if (!rows.length) return null;

  const exact = version !== undefined && version !== null && version !== ''
    ? rows.find((r) => String(r.category_id) === String(cat.id))
    : rows.find((r) => String(r.category_id) === String(cat.id) && r.is_default) || rows.find((r) => String(r.category_id) === String(cat.id));
  const chosen = exact || rows[0];
  const inheritedFrom = String(chosen.category_id) !== String(cat.id) ? String(chosen.category_id) : null;

  let config = scenarioRowToConfig(chosen);
  // Явный сценарий категории может продолжать ближайшего предка. Раньше флаг
  // inherit_parent сохранялся, но не влиял на результат: предок брался только
  // когда своего сценария нет. Теперь наследование работает и в этом случае —
  // правила дочернего сценария переопределяют родительские по id/key.
  if (exact && chosen.inherit_parent !== false) {
    const ancestorRow = chain.slice(1)
      .map((id) => rows.find((r) => String(r.category_id) === String(id)))
      .find(Boolean);
    if (ancestorRow) config = mergeScenarioConfigs(scenarioRowToConfig(ancestorRow), config);
  }
  if (chosen.extends_scenario_id) {
    try {
      const { rows: parents } = await db.query(
        'SELECT * FROM publication_scenarios WHERE id = $1', [chosen.extends_scenario_id]
      );
      if (parents[0]) config = mergeScenarioConfigs(scenarioRowToConfig(parents[0]), config);
    } catch (e) {
      if (!isMissingTable(e)) throw e;
    }
  }

  let photoRules;
  try {
    const scenarioIds = [chosen.id, chosen.extends_scenario_id].filter(Boolean);
    photoRules = await loadPhotoRules(scenarioIds, db);
  } catch (e) {
    if (isMissingTable(e)) photoRules = [];
    else throw e;
  }
  // Явные правила из config сценария имеют приоритет над строками photo_rules.
  const mergedPhotoRules = photoRules.length
    ? photoRules
    : config.photo_rules;

  const result = {
    scenario: {
      scenario_id: config.scenario_id,
      category_id: cat.id,
      version: config.version,
      title: config.title,
      description: config.description,
      source: 'database',
      resolved_from: inheritedFrom || cat.id,
      inherit_parent: config.inherit_parent,
    },
    steps: config.steps,
    groups: config.groups,
    field_rules: config.field_rules,
    validation_rules: config.validation_rules,
    photo_rules: mergedPhotoRules,
    preview_sections: config.preview_sections,
    card_fields: config.card_fields,
    source: 'database',
    resolved_from: inheritedFrom || cat.id,
  };
  cache.set(cacheKey, result, TTL.MEDIUM);
  return result;
}

/**
 * Полный сценарий для /schema: БД или legacy-fallback.
 * field_rules применяются к определениям характеристик, чтобы серверная
 * валидация и форма видели одинаковые обязательные поля.
 */
export async function resolveScenarioSchema(category, attributes, options = {}) {
  const resolved = await getScenarioForCategory(category.id, options);
  if (!resolved) {
    return legacyFallbackScenario({
      categoryId: category.id,
      categoryName: category.name,
      attributes,
    });
  }
  return {
    ...resolved,
    // На всякий случай подстраховываем секции легаси, если админка их не задала.
    preview_sections: resolved.preview_sections?.length
      ? resolved.preview_sections
      : legacyFallbackScenario({ categoryId: category.id, attributes }).preview_sections,
  };
}

/** Применяет field_rules сценария к определениям (используется в /schema). */
export function applyScenarioFieldRules(defs, fieldRules) {
  return applyFieldRules(defs, fieldRules);
}

// ---------------------------------------------------------
// Админский конструктор сценариев
// ---------------------------------------------------------

export async function listScenarios({ categoryId, db = pool } = {}) {
  try {
    const sql = categoryId
      ? `SELECT s.* FROM publication_scenarios s WHERE s.category_id = $1
         ORDER BY s.version DESC, s.scenario_key`
      : `SELECT s.* FROM publication_scenarios s ORDER BY s.created_at DESC LIMIT 200`;
    const { rows } = await db.query(sql, categoryId ? [categoryId] : []);
    return rows;
  } catch (e) {
    if (isMissingTable(e)) return [];
    throw e;
  }
}

export async function getScenarioById(id, { db = pool } = {}) {
  const { rows } = await db.query('SELECT * FROM publication_scenarios WHERE id = $1', [id]);
  return rows[0] ?? null;
}

/** Данные для админского редактора: сценарий, нормализованный config и правила фото. */
export async function getScenarioDetails(id, { db = pool } = {}) {
  const scenario = await getScenarioById(id, { db });
  if (!scenario) return null;
  let photoRules = [];
  try {
    const { rows } = await db.query(
      `SELECT id, scenario_id, rule_key, title, description, tip, is_required,
              is_primary, min_count, max_count, sort_order
       FROM category_photo_rules
       WHERE scenario_id = $1 AND is_archived = false
       ORDER BY sort_order, title`,
      [id]
    );
    photoRules = rows;
  } catch (e) {
    if (!isMissingTable(e)) throw e;
  }
  return { scenario, config: scenarioRowToConfig(scenario), photo_rules: photoRules };
}

export async function createScenario(body, { db = pool } = {}) {
  const {
    category_id, scenario_key, version, title = '', description = '',
    extends_scenario_id = null, inherit_parent = true, is_default = false, config = {},
  } = body || {};
  if (!category_id || !scenario_key) {
    const error = new Error('Укажите категорию и ключ сценария');
    error.status = 400;
    throw error;
  }
  const nextVersion = version
    ? Number(version)
    : await nextScenarioVersion(category_id, scenario_key, db);
  const cleanConfig = normalizeScenarioConfig(config, { category_id, scenario_key, version: nextVersion });
  const { rows } = await db.query(
    `INSERT INTO publication_scenarios
       (category_id, scenario_key, version, status, title, description,
        extends_scenario_id, inherit_parent, is_default, config)
     VALUES ($1,$2,$3,'draft',$4,$5,$6,$7,$8,$9) RETURNING *`,
    [category_id, scenario_key, nextVersion, title, description, extends_scenario_id,
     !!inherit_parent, !!is_default, JSON.stringify(cleanConfig)]
  );
  invalidateScenarioCache();
  return rows[0];
}

export async function nextScenarioVersion(categoryId, scenarioKey, db = pool) {
  const { rows } = await db.query(
    'SELECT COALESCE(MAX(version), 0) + 1 AS next FROM publication_scenarios WHERE category_id = $1 AND scenario_key = $2',
    [categoryId, scenarioKey]
  );
  return Number(rows[0]?.next) || 1;
}

export async function updateScenario(id, body, { db = pool } = {}) {
  const allowed = ['title', 'description', 'config', 'extends_scenario_id', 'inherit_parent', 'is_default'];
  const fields = [];
  const params = [id];
  for (const key of allowed) {
    if (body?.[key] === undefined) continue;
    if (key === 'config') {
      params.push(JSON.stringify(normalizeScenarioConfig(body[key])));
    } else {
      params.push(body[key]);
    }
    fields.push(`${key} = $${params.length}`);
  }
  if (!fields.length) return getScenarioById(id, { db });
  const { rows } = await db.query(
    `UPDATE publication_scenarios SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $1 RETURNING *`,
    params
  );
  invalidateScenarioCache();
  return rows[0] ?? null;
}

export async function publishScenario(id, { db = pool } = {}) {
  const current = await getScenarioById(id, { db });
  if (!current) return null;
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    // Публикация всегда делает сценарий основным. Иначе partial unique index
    // (category_id) WHERE status='active' AND is_default ловил конфликт, если
    // публиковали черновик с is_default=false в категории с активным сценарием.
    await client.query(
      `UPDATE publication_scenarios SET is_default = false, updated_at = NOW()
       WHERE category_id = $1 AND id <> $2 AND status = 'active'`,
      [current.category_id, id]
    );
    const { rows } = await client.query(
      `UPDATE publication_scenarios
       SET status = 'active', is_default = true, published_at = NOW(), updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [id]
    );
    await client.query('COMMIT');
    invalidateScenarioCache();
    return rows[0] ?? null;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

export async function archiveScenario(id, { db = pool } = {}) {
  const { rows } = await db.query(
    `UPDATE publication_scenarios SET status = 'archived', is_default = false, updated_at = NOW()
     WHERE id = $1 RETURNING *`,
    [id]
  );
  invalidateScenarioCache();
  return rows[0] ?? null;
}

export async function upsertPhotoRule(scenarioId, body, { db = pool } = {}) {
  const {
    rule_key, title, description = '', tip = '', is_required = false,
    is_primary = false, min_count = 0, max_count = 1, sort_order = 0,
  } = body || {};
  if (!rule_key || !title) {
    const error = new Error('Укажите ключ и название правила фото');
    error.status = 400;
    throw error;
  }
  const { rows } = await db.query(
    `INSERT INTO category_photo_rules
       (scenario_id, rule_key, title, description, tip, is_required,
        is_primary, min_count, max_count, sort_order)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (scenario_id, rule_key) DO UPDATE SET
       title = EXCLUDED.title, description = EXCLUDED.description,
       tip = EXCLUDED.tip, is_required = EXCLUDED.is_required,
       is_primary = EXCLUDED.is_primary, min_count = EXCLUDED.min_count,
       max_count = EXCLUDED.max_count, sort_order = EXCLUDED.sort_order,
       is_archived = false, updated_at = NOW()
     RETURNING *`,
    [scenarioId, rule_key, title, description, tip, !!is_required, !!is_primary,
     Math.max(0, Number(min_count) || 0), Math.max(1, Number(max_count) || 1),
     Number(sort_order) || 0]
  );
  invalidateScenarioCache();
  return rows[0];
}

export async function updatePhotoRule(id, body, { db = pool } = {}) {
  const allowed = ['rule_key', 'title', 'description', 'tip', 'is_required', 'is_primary',
    'min_count', 'max_count', 'sort_order', 'is_archived'];
  const fields = [];
  const params = [id];
  for (const key of allowed) {
    if (body?.[key] === undefined) continue;
    params.push(body[key]);
    fields.push(`${key} = $${params.length}`);
  }
  if (!fields.length) return null;
  const { rows } = await db.query(
    `UPDATE category_photo_rules SET ${fields.join(', ')}, updated_at = NOW()
     WHERE id = $1 RETURNING *`, params
  );
  invalidateScenarioCache();
  return rows[0] ?? null;
}

export async function deletePhotoRule(id, { db = pool } = {}) {
  await db.query('UPDATE category_photo_rules SET is_archived = true, updated_at = NOW() WHERE id = $1', [id]);
  invalidateScenarioCache();
  return { ok: true };
}
