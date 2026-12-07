import express from 'express';
import pool from '../db.js';
import { auth, adminOnly, asyncHandler } from '../auth.js';
import { slugify } from '../utils/slugify.js';
import {
  getAttributeDefinitions,
  getDictByKey,
  getDictItems,
  getDictItemDescendants,
  invalidateClassificationCache,
  AttributeValidationError,
} from '../lib/classification.js';
import {
  resolveScenarioSchema,
  applyScenarioFieldRules,
  listScenarios,
  createScenario,
  updateScenario,
  publishScenario,
  archiveScenario,
  upsertPhotoRule,
  updatePhotoRule,
  deletePhotoRule,
  getScenarioDetails,
} from '../lib/scenario.js';

const router = express.Router();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Публичная схема категории: уровни + характеристики + метаданные справочников. */
router.get('/categories/:id/schema', asyncHandler(async (req, res) => {
  // Редактирование старых объявлений должно открываться даже если их
  // legacy-категория скрыта из навигации (is_archived = true).
  const includeArchived = String(req.query.include_archived || '') === '1';
  const { rows } = await pool.query(
    `SELECT id, name, slug, parent_id, path, depth, levels FROM categories
     WHERE (id::text = $1 OR slug = $1) AND (is_archived = false OR $2::boolean)`,
    [req.params.id, includeArchived]
  );
  const cat = rows[0];
  if (!cat) return res.status(404).json({ error: 'Категория не найдена' });

  const attributes = await getAttributeDefinitions(cat.id, { subtree: false });
  const dictIds = [...new Set(attributes.map((a) => a.dict_id).filter(Boolean))];
  const dictRows = dictIds.length
    ? (await pool.query('SELECT id, key, name, entity_kind FROM catalog_dicts WHERE id = ANY($1::uuid[])', [dictIds])).rows
    : [];
  const dictByKey = new Map(dictRows.map((d) => [d.key, d]));
  // Атрибуты хранят dict_id (UUID), поэтому для них нужен отдельный индекс:
  // поиск по dictByKey (ключ словаря) вернул бы null для всех полей.
  const dictById = new Map(dictRows.map((d) => [d.id, d]));

  const attrsWithDict = attributes.map((a) => ({ ...a, dict: dictById.get(a.dict_id)?.key ?? null }));

  // Сценарий публикации. Если в БД нет ни одного сценария (в том числе до
  // применения миграции 076), возвращаем legacy-конфигурацию с прежними
  // шестью шагами — старые клиенты продолжают работать без изменений.
  const scenarioVersion = req.query.scenario_version || undefined;
  const scenarioKey = req.query.scenario_key || undefined;
  const scenarioData = await resolveScenarioSchema(
    { id: cat.id, name: cat.name },
    attrsWithDict,
    { version: scenarioVersion, scenarioKey }
  );
  const { scenario, steps, groups, field_rules, validation_rules,
    photo_rules, preview_sections, card_fields } = scenarioData;
  const finalAttributes = applyScenarioFieldRules(attrsWithDict, field_rules);

  const configured = Array.isArray(cat.levels) ? cat.levels : [];
  const levels = configured.length
    ? configured.map((l) => ({ ...l, dict_id: dictByKey.get(l.dict)?.id ?? null }))
    : finalAttributes
        .filter((a) => a.dict_id)
        .map((a) => ({
          key: a.key, label: a.label, dict: dictById.get(a.dict_id)?.key ?? null,
          dict_id: a.dict_id, required: a.is_required,
          depends_on: Array.isArray(a.depends_on) ? a.depends_on : [],
        }));

  res.json({
    category: { id: cat.id, name: cat.name, slug: cat.slug, path: cat.path, depth: cat.depth },
    levels,
    attributes: finalAttributes,
    dicts: dictRows,
    // Новый контракт сценариев (обратно совместим: старые поля выше не тронуты).
    scenario,
    steps,
    groups,
    field_rules,
    validation_rules,
    photo_rules,
    preview_sections,
    card_fields,
    scenario_version: scenario?.version ?? 1,
  });
}));

/** Фильтруемые характеристики категории (для каталога и поиска). */
router.get('/categories/:id/attributes', asyncHandler(async (req, res) => {
  const key = String(req.params.id || '');
  const { rows: cats } = await pool.query(
    'SELECT id, name FROM categories WHERE id::text = $1 OR slug = $1', [key]
  );
  if (!cats[0]) return res.status(404).json({ error: 'Категория не найдена' });
  let defs = await getAttributeDefinitions(cats[0].id, { subtree: true });
  const dictIds = [...new Set(defs.map((d) => d.dict_id).filter(Boolean))];
  const dictRows = dictIds.length
    ? (await pool.query('SELECT id, key, name, entity_kind FROM catalog_dicts WHERE id = ANY($1::uuid[])', [dictIds])).rows
    : [];
  const dictById = new Map(dictRows.map((d) => [d.id, d]));
  const withDict = defs.map((d) => ({
    ...d,
    dict: dictById.get(d.dict_id)?.key ?? d.dict ?? null,
    dict_key: dictById.get(d.dict_id)?.key ?? d.dict_key ?? null,
    dict_name: dictById.get(d.dict_id)?.name ?? d.dict_name ?? null,
  }));
  // Фильтры каталога — часть той же сценарной схемы, что и мастер.
  // Иначе поле, скрытое/переопределённое в сценарии, остаётся в поиске.
  const scenarioData = await resolveScenarioSchema(
    { id: cats[0].id, name: cats[0].name },
    withDict,
    {
      version: req.query.scenario_version || undefined,
      scenarioKey: req.query.scenario_key || undefined,
    }
  );
  defs = applyScenarioFieldRules(withDict, scenarioData.field_rules);

  const byKey = new Map();
  for (const d of defs) {
    if (!d.is_filterable) continue;
    // VIN/госномер — защищённые служебные поля, в каталоге их не показываем.
    if (d.sensitive_kind || d.type === 'vin' || d.type === 'state_number') continue;
    const existing = byKey.get(d.key);
    // Собственное определение категории важнее унаследованного: legacy-поле
    // потомка с type=text не должно перекрывать справочник самой категории.
    if (existing && existing.category_id === cats[0].id) continue;
    if (existing && d.category_id !== cats[0].id) continue;
    byKey.set(d.key, d);
  }
  res.json({
    attributes: [...byKey.values()].sort((a, b) => a.sort_order - b.sort_order),
    scenario: scenarioData.scenario,
  });
}));

/** Список справочников (для админки и мастера). */
router.get('/dicts', asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, key, name, entity_kind, is_global, is_archived, sort_order
     FROM catalog_dicts WHERE is_archived = false ORDER BY sort_order, name`
  );
  res.json({ dicts: rows });
}));

/**
 * Пакетная подпись выбранных значений по стабильным ID.
 * Используется мастером и каталогом, чтобы не показывать пользователю UUID.
 */
router.get('/dicts/items/resolve', asyncHandler(async (req, res) => {
  const raw = String(req.query.ids || '');
  const ids = raw.split(',').map((v) => v.trim()).filter((v) => UUID_RE.test(v)).slice(0, 200);
  if (!ids.length) return res.json({ items: [] });
  const { rows } = await pool.query(
    `SELECT id, dict_id, parent_id, name, slug, code FROM catalog_dict_items
     WHERE id = ANY($1::uuid[])`,
    [ids]
  );
  res.json({ items: rows });
}));

/** Элементы справочника: только запрошенный уровень, без загрузки всего дерева. */
router.get('/dicts/:key/items', asyncHandler(async (req, res) => {
  const result = await getDictItems({
    dictKey: req.params.key,
    parentId: req.query.parent || null,
    search: String(req.query.q || ''),
    limit: req.query.limit || 50,
    offset: req.query.offset || 0,
  });
  res.json(result);
}));

/** Поиск по маркам/моделям внутри одного справочника (trigram-индекс). */
router.get('/dicts/:key/search', asyncHandler(async (req, res) => {
  const result = await getDictItems({
    dictKey: req.params.key,
    search: String(req.query.q || ''),
    limit: req.query.limit || 20,
  });
  res.json(result);
}));

/** Потомки элемента справочника — для зависимых выпадающих списков. */
router.get('/dicts/items/:id/children', asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, dict_id, parent_id, name, slug, code, aliases, sort_order
     FROM catalog_dict_items
     WHERE parent_id = $1 AND is_archived = false ORDER BY sort_order, name`,
    [req.params.id]
  );
  const ids = await getDictItemDescendants([req.params.id]);
  res.json({ items: rows, descendant_ids: ids });
}));

/** Получение одного элемента справочника по id (для восстановления черновика). */
router.get('/dicts/items/:id', asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, dict_id, parent_id, name, slug, code, aliases, meta
     FROM catalog_dict_items WHERE id = $1 AND is_archived = false`,
    [req.params.id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Элемент справочника не найден' });
  res.json({ item: rows[0] });
}));

// ---------------------------------------------------------
// Административный конструктор классификации
// ---------------------------------------------------------
const admin = [auth, adminOnly];

router.get('/admin/overview', ...admin, asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT
       (SELECT count(*)::int FROM categories) AS categories,
       (SELECT count(*)::int FROM catalog_dicts WHERE is_archived = false) AS dicts,
       (SELECT count(*)::int FROM catalog_dict_items WHERE is_archived = false) AS dict_items,
       (SELECT count(*)::int FROM category_filters WHERE is_archived = false) AS attributes,
       (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.depth, x.name), '[]'::jsonb)
          FROM (
            SELECT id, name, slug, parent_id, path, depth, levels, is_archived
            FROM categories ORDER BY depth, name
          ) x) AS category_list,
       (SELECT COALESCE(jsonb_agg(to_jsonb(d) ORDER BY d.sort_order, d.name), '[]'::jsonb)
          FROM (
            SELECT id, key, name, entity_kind, category_id, is_global, is_archived, sort_order
            FROM catalog_dicts ORDER BY sort_order, name
          ) d) AS dict_list,
       (SELECT COALESCE(jsonb_agg(to_jsonb(i) ORDER BY i.sort_order, i.name), '[]'::jsonb)
          FROM (
            SELECT id, dict_id, parent_id, name, slug, code, aliases, sort_order, is_archived
            FROM catalog_dict_items ORDER BY sort_order, name
          ) i) AS item_list,
       (SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.sort_order, a.label), '[]'::jsonb)
          FROM (
            SELECT cf.*, d.key AS dict_key, c.name AS category_name
            FROM category_filters cf
            LEFT JOIN catalog_dicts d ON d.id = cf.dict_id
            LEFT JOIN categories c ON c.id = cf.category_id
            ORDER BY cf.sort_order, cf.label
          ) a) AS attribute_list`
  );
  res.json(rows[0]);
}));

router.post('/admin/dicts', ...admin, asyncHandler(async (req, res) => {
  const b = req.body || {};
  if (!b.name || !b.key) return res.status(400).json({ error: 'Ключ и название обязательны' });
  const key = slugify(b.key) || b.key;
  const { rows } = await pool.query(
    `INSERT INTO catalog_dicts (key, name, entity_kind, category_id, is_global, sort_order, description)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [key, b.name, b.entity_kind || 'custom', b.category_id || null,
     b.is_global !== false, Number(b.sort_order) || 0, b.description || '']
  );
  invalidateClassificationCache();
  res.status(201).json({ dict: rows[0] });
}));

router.patch('/admin/dicts/:id', ...admin, asyncHandler(async (req, res) => {
  const b = req.body || {};
  const { rows } = await pool.query(
    `UPDATE catalog_dicts SET
       name = COALESCE($2,name), entity_kind = COALESCE($3,entity_kind),
       sort_order = COALESCE($4,sort_order), description = COALESCE($5,description),
       is_archived = COALESCE($6,is_archived), updated_at = NOW()
     WHERE id = $1 RETURNING *`,
    [req.params.id, b.name, b.entity_kind, b.sort_order, b.description, b.is_archived]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Справочник не найден' });
  invalidateClassificationCache();
  res.json({ dict: rows[0] });
}));

/** Архивирование вместо удаления: значения из объявлений остаются валидными. */
router.delete('/admin/dicts/:id', ...admin, asyncHandler(async (req, res) => {
  await pool.query('UPDATE catalog_dicts SET is_archived = true, updated_at = NOW() WHERE id = $1', [req.params.id]);
  invalidateClassificationCache();
  res.json({ ok: true });
}));

router.post('/admin/dicts/:id/items', ...admin, asyncHandler(async (req, res) => {
  const b = req.body || {};
  if (!b.name) return res.status(400).json({ error: 'Название обязательно' });
  const base = slugify(b.slug || b.code || b.name) || `item-${Date.now().toString(36)}`;
  const { rows: existing } = await pool.query(
    'SELECT id FROM catalog_dict_items WHERE dict_id = $1 AND slug = $2', [req.params.id, base]
  );
  const slug = existing.length ? `${base}-${Date.now().toString(36)}` : base;
  const { rows } = await pool.query(
    `INSERT INTO catalog_dict_items
       (dict_id, parent_id, name, slug, code, aliases, meta, sort_order)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [req.params.id, b.parent_id || null, b.name, slug, b.code || null,
     JSON.stringify(Array.isArray(b.aliases) ? b.aliases : []),
     JSON.stringify(b.meta || {}), Number(b.sort_order) || 0]
  );
  invalidateClassificationCache();
  res.status(201).json({ item: rows[0] });
}));

router.patch('/admin/dicts/items/:id', ...admin, asyncHandler(async (req, res) => {
  const b = req.body || {};
  const { rows } = await pool.query(
    `UPDATE catalog_dict_items SET
       name = COALESCE($2,name), parent_id = CASE WHEN $3::boolean THEN $4 ELSE parent_id END,
       code = COALESCE($5,code), aliases = COALESCE($6,aliases), meta = COALESCE($7,meta),
       sort_order = COALESCE($8,sort_order), is_archived = COALESCE($9,is_archived),
       updated_at = NOW()
     WHERE id = $1 RETURNING *`,
    [req.params.id, b.name, b.parent_id !== undefined, b.parent_id || null,
     b.code, b.aliases ? JSON.stringify(b.aliases) : null, b.meta ? JSON.stringify(b.meta) : null,
     b.sort_order, b.is_archived]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Элемент не найден' });
  invalidateClassificationCache();
  res.json({ item: rows[0] });
}));

router.delete('/admin/dicts/items/:id', ...admin, asyncHandler(async (req, res) => {
  // Не архивируем элемент, если он используется объявлениями: иначе карточки
  // потеряют подпись. Возвращаем понятную ошибку вместо тихой поломки.
  const used = await pool.query(
    'SELECT 1 FROM listing_filter_values WHERE dict_item_id = $1 LIMIT 1', [req.params.id]
  );
  if (used.rowCount) return res.status(409).json({ error: 'Значение используется объявлениями — можно только переименовать' });
  await pool.query('UPDATE catalog_dict_items SET is_archived = true, updated_at = NOW() WHERE id = $1', [req.params.id]);
  invalidateClassificationCache();
  res.json({ ok: true });
}));

const ATTR_TYPES = ['select', 'multiselect', 'number', 'range', 'checkbox', 'text',
  'date', 'dictionary', 'color', 'vin', 'state_number', 'switch', 'address', 'coordinates'];

router.post('/admin/attributes', ...admin, asyncHandler(async (req, res) => {
  const b = req.body || {};
  if (!b.category_id || !b.key || !b.label || !ATTR_TYPES.includes(b.type)) {
    return res.status(400).json({ error: 'Укажите категорию, ключ, название и допустимый тип поля' });
  }
  try {
    const { rows } = await pool.query(
      `INSERT INTO category_filters
         (category_id, key, label, type, options, unit, placeholder, min_value, max_value,
          is_required, is_filterable, sort_order, dict_id, show_in_form, show_in_card,
          is_sortable, depends_on, sensitive_kind, scope,
          field_group, step_id, preview_slot, card_priority, show_in_preview,
          visibility_condition, validation_rules, default_value)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,
               $20,$21,$22,$23,$24,$25,$26,$27)
       RETURNING *`,
      [b.category_id, b.key, b.label, b.type, JSON.stringify(b.options || []), b.unit || null,
       b.placeholder || null, b.min_value ?? null, b.max_value ?? null,
       !!b.is_required, b.is_filterable !== false, Number(b.sort_order) || 0,
       b.dict_id || null, b.show_in_form !== false, b.show_in_card !== false,
       !!b.is_sortable, JSON.stringify(b.depends_on || []), b.sensitive_kind || null,
       b.scope || 'category',
       b.field_group || null, b.step_id || null, b.preview_slot || null,
       Number(b.card_priority) || 0, b.show_in_preview !== false,
       JSON.stringify(b.visibility_condition || {}), JSON.stringify(b.validation_rules || {}),
       b.default_value === undefined ? null : JSON.stringify(b.default_value)]
    );
    invalidateClassificationCache();
    return res.status(201).json({ attribute: rows[0] });
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Поле с таким ключом уже есть в категории' });
    if (e.code === '23514') return res.status(400).json({ error: 'Недопустимое значение типа или несовместимое защищённое поле' });
    throw e;
  }
}));

router.patch('/admin/attributes/:id', ...admin, asyncHandler(async (req, res) => {
  const b = req.body || {};
  const fields = ['label', 'type', 'options', 'unit', 'placeholder', 'min_value', 'max_value',
    'is_required', 'is_filterable', 'sort_order', 'dict_id', 'show_in_form', 'show_in_card',
    'is_sortable', 'depends_on', 'sensitive_kind', 'scope', 'is_archived',
    'field_group', 'step_id', 'preview_slot', 'card_priority', 'show_in_preview',
    'visibility_condition', 'validation_rules', 'default_value'];
  const sets = [];
  const params = [req.params.id];
  for (const f of fields) {
    if (b[f] === undefined) continue;
    params.push(['options', 'depends_on', 'visibility_condition', 'validation_rules', 'default_value'].includes(f)
      ? JSON.stringify(b[f]) : b[f]);
    sets.push(`${f} = $${params.length}`);
  }
  if (!sets.length) return res.status(400).json({ error: 'Нет изменений' });
  try {
    const { rows } = await pool.query(
      `UPDATE category_filters SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1 RETURNING *`, params
    );
    if (!rows[0]) return res.status(404).json({ error: 'Поле не найдено' });
    invalidateClassificationCache();
    res.json({ attribute: rows[0] });
  } catch (e) {
    if (e.code === '23514') return res.status(400).json({ error: 'Недопустимое значение поля' });
    throw e;
  }
}));

/** Архивирование характеристики; значения старых объявлений сохраняются. */
router.delete('/admin/attributes/:id', ...admin, asyncHandler(async (req, res) => {
  await pool.query('UPDATE category_filters SET is_archived = true, updated_at = NOW() WHERE id = $1', [req.params.id]);
  invalidateClassificationCache();
  res.json({ ok: true });
}));

/** Настройка уровней классификации категории. */
router.patch('/admin/categories/:id/levels', ...admin, asyncHandler(async (req, res) => {
  const levels = req.body?.levels;
  if (!Array.isArray(levels)) return res.status(400).json({ error: 'levels должен быть массивом' });
  const { rows } = await pool.query(
    'UPDATE categories SET levels = $2, updated_at = NOW() WHERE id = $1 RETURNING id, levels',
    [req.params.id, JSON.stringify(levels)]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Категория не найдена' });
  invalidateClassificationCache();
  res.json({ category: rows[0] });
}));

// ---------------------------------------------------------
// Админский конструктор сценариев публикации
// ---------------------------------------------------------
router.get('/admin/scenarios', ...admin, asyncHandler(async (req, res) => {
  const list = await listScenarios({ categoryId: req.query.category_id || undefined });
  res.json({ scenarios: list });
}));

router.get('/admin/scenarios/:id', ...admin, asyncHandler(async (req, res) => {
  const detail = await getScenarioDetails(req.params.id);
  if (!detail) return res.status(404).json({ error: 'Сценарий не найден' });
  res.json(detail);
}));

router.post('/admin/scenarios', ...admin, asyncHandler(async (req, res) => {
  try {
    const scenario = await createScenario(req.body || {});
    res.status(201).json({ scenario });
  } catch (e) {
    if (e.status === 400) return res.status(400).json({ error: e.message });
    if (e.code === '23505') return res.status(409).json({ error: 'Такая версия сценария уже существует' });
    throw e;
  }
}));

router.patch('/admin/scenarios/:id', ...admin, asyncHandler(async (req, res) => {
  const scenario = await updateScenario(req.params.id, req.body || {});
  if (!scenario) return res.status(404).json({ error: 'Сценарий не найден' });
  res.json({ scenario });
}));

router.post('/admin/scenarios/:id/publish', ...admin, asyncHandler(async (req, res) => {
  const scenario = await publishScenario(req.params.id);
  if (!scenario) return res.status(404).json({ error: 'Сценарий не найден' });
  res.json({ scenario });
}));

router.delete('/admin/scenarios/:id', ...admin, asyncHandler(async (req, res) => {
  const scenario = await archiveScenario(req.params.id);
  if (!scenario) return res.status(404).json({ error: 'Сценарий не найден' });
  res.json({ ok: true });
}));

router.post('/admin/scenarios/:id/photo-rules', ...admin, asyncHandler(async (req, res) => {
  try {
    const rule = await upsertPhotoRule(req.params.id, req.body || {});
    res.status(201).json({ rule });
  } catch (e) {
    if (e.status === 400) return res.status(400).json({ error: e.message });
    throw e;
  }
}));

router.patch('/admin/photo-rules/:id', ...admin, asyncHandler(async (req, res) => {
  const rule = await updatePhotoRule(req.params.id, req.body || {});
  if (!rule) return res.status(404).json({ error: 'Правило фото не найдено' });
  res.json({ rule });
}));

router.delete('/admin/photo-rules/:id', ...admin, asyncHandler(async (req, res) => {
  await deletePhotoRule(req.params.id);
  res.json({ ok: true });
}));

router.use((err, req, res, next) => {
  if (err instanceof AttributeValidationError) {
    return res.status(err.status).json({ error: err.message, errors: err.errors });
  }
  next(err);
});

export default router;
