import express from 'express';
import pool from '../db.js';
import { auth, adminOnly, asyncHandler } from '../auth.js';
import { uniqueSlug } from '../utils/slugify.js';
import cache, { TTL } from '../cache.js';
import { invalidateClassificationCache } from '../lib/classification.js';

const router = express.Router();

// Общая логика построения дерева категорий (с кэшем) — используется и в
// GET /categories, и в алиасе GET /categories/tree для мобильного приложения.
async function getCategoryTree() {
  const cached = cache.get('categories:tree');
  if (cached) return cached;

  const { rows } = await pool.query(
    `SELECT id, name, slug, icon, parent_id, sort_order, is_active,
            is_paid, has_safe_deal, required, filters, levels, path, depth,
            is_archived, created_at
     FROM categories
     WHERE is_active = true AND is_archived = false
     ORDER BY COALESCE((SELECT sort_order FROM categories p WHERE p.id = categories.parent_id), 0),
              parent_id NULLS FIRST,
              sort_order,
              name`
  );

  // Рекурсивное вложение: дерево может быть любой глубины (сейчас 3 уровня:
  // корень → раздел → марка). Раньше здесь был только один уровень,
  // из-за чего марки из 068 «терялись» и не показывались в каталоге.
  const byParent = new Map();
  for (const c of rows) {
    if (!c.parent_id) continue;
    if (!byParent.has(c.parent_id)) byParent.set(c.parent_id, []);
    byParent.get(c.parent_id).push(c);
  }
  function nest(category) {
    const children = byParent.get(category.id) || [];
    return {
      ...category,
      children: children.map(nest),
    };
  }
  const tree = rows.filter((c) => !c.parent_id).map(nest);

  cache.set('categories:tree', tree, TTL.MEDIUM);
  return tree;
}

/** Компактный список только корневых категорий (для главной мобильного
 *  приложения): без детей, фильтров и служебных полей — единицы килобайт
 *  вместо ~400 КБ полного дерева. */
function rootCategoriesOnly(tree) {
  return tree.map((c) => ({
    id: c.id,
    name: c.name,
    slug: c.slug,
    icon: c.icon,
    parent_id: c.parent_id,
    listings_count: c.listings_count ?? c.count ?? 0,
    children: [],
  }));
}

function wantsRootCategories(req) {
  const raw = String(req.query.root ?? req.query.roots ?? '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes';
}

// GET /api/categories — all active categories, tree-ish (parent first), sorted.
// `?root=1` — только корневые категории (лёгкий ответ для главной).
// Результат кэшируется: категории меняются редко, а запрос дорогой (вложенный
// подзапрос на сортировку). Это ускоряет первый рендер.
router.get('/', asyncHandler(async (req, res) => {
  const tree = await getCategoryTree();
  res.json({ categories: wantsRootCategories(req) ? rootCategoriesOnly(tree) : tree });
}));

// GET /api/categories/tree — то же самое дерево (алиас; мобильное приложение
// вызывает именно этот путь). Раньше он отсутствовал, и каталог в мобилке
// падал на fallback-запрос.
router.get('/tree', asyncHandler(async (req, res) => {
  const tree = await getCategoryTree();
  res.json({ categories: wantsRootCategories(req) ? rootCategoriesOnly(tree) : tree });
}));

// GET /api/categories/:id/filters — описание фильтров категории.
// Форма объявления рисует по нему поля, подбор — строит панель.
// Принимается и id, и slug категории; если slug — отдаём фильтры этой
// категории и всех её подкатегорий (в выдаче родителя смешаны все виды
// объявлений, значит и набор полей должен быть общим).
router.get('/:idOrSlug/filters', asyncHandler(async (req, res) => {
  const key = String(req.params.idOrSlug || '');
  const { rows: cats } = await pool.query(
    `SELECT c.id, c.name, c.slug, c.parent_id
       FROM categories c
      WHERE c.slug = $1 OR c.id::text = $1`,
    [key]
  );
  const cat = cats[0];
  if (!cat) return res.status(404).json({ error: 'Категория не найдена' });

  // Свои фильтры — всегда. Плюс фильтры ВСЕХ потомков: дерево теперь
  // трёхуровневое (Авто → Легковые → Toyota), а раньше заглядывали только
  // на один уровень, и маркиthird-level выпадали из подбора.
  const { rows: descendants } = await pool.query(
    `WITH RECURSIVE tree AS (
       SELECT id FROM categories WHERE id = $1
       UNION ALL
       SELECT c.id FROM categories c
         JOIN tree t ON c.parent_id = t.id
        WHERE c.is_active = true
     )
     SELECT id FROM tree`,
    [cat.id]
  );
  const ids = descendants.map((row) => row.id);

  // Прямые дети нужны для подсчёта «общих» фильтров и счётчика разделов.
  const { rows: kids } = await pool.query(
    'SELECT id FROM categories WHERE parent_id = $1 AND is_active = true',
    [cat.id]
  );

  const { rows: rawFilters } = await pool.query(
    `SELECT cf.id, cf.category_id, cf.key, cf.label, cf.type, cf.options, cf.unit,
            cf.placeholder, cf.min_value, cf.max_value, cf.is_required, cf.is_filterable,
            cf.sort_order, cf.dict_id, cf.show_in_form, cf.show_in_card, cf.is_sortable,
            cf.depends_on, cf.sensitive_kind, cf.scope, d.key AS dict_key, d.name AS dict_name
       FROM category_filters cf
       LEFT JOIN catalog_dicts d ON d.id = cf.dict_id
      WHERE cf.category_id = ANY($1::uuid[]) AND cf.is_archived = false
      ORDER BY cf.sort_order, cf.label`,
    [ids]
  );

  // Сколько подкатегорий имеют этот фильтр. У родителя («Недвижимость»)
  // общие фильтры — те, что есть минимум у двух подкатегорий: площадь,
  // этаж, тип сделки. Остальные («Комнат» есть только у квартир) в общую
  // панель не выкладываем — иначе наверху страницы вырастает простыня из
  // 14 полей, половина из которых в подкатегории невозможна.
  const childIds = new Set(kids.map((k) => k.id));
  const keyCount = new Map();
  for (const f of rawFilters) {
    if (!childIds.has(f.category_id)) continue;
    keyCount.set(f.key, (keyCount.get(f.key) ?? 0) + 1);
  }
  const childTotal = kids.length;

  // Одинаковый ключ в разных подкатегориях (area/floor есть и у квартир,
  // и у домов) схлопываем: в панели подбора два поля «Площадь» — шум.
  const byKey = new Map();
  for (const f of rawFilters) {
    const prev = byKey.get(f.key);
    const scopes = keyCount.get(f.key) ?? 0;
    if (!prev) {
      byKey.set(f.key, { ...f, scopes, is_shared: childTotal === 0 || scopes >= 2 });
      continue;
    }
    // Собственное определение запрошенной категории важнее унаследованного:
    // legacy-поле потомка с type=text не должно перекрывать справочник самой
    // категории. То же правило используется в /api/classification/.../attributes.
    if (f.category_id === cat.id) {
      byKey.set(f.key, {
        ...f,
        scopes: Math.max(prev.scopes, scopes),
        is_shared: prev.is_shared,
      });
      continue;
    }
    if (prev.category_id === cat.id) continue;
    const merged = { ...prev, scopes: Math.max(prev.scopes, scopes) };
    // Из нескольких определений оставляем самое узкое (границы), а варианты
    // объединяем, если они не совпадают.
    if (f.min_value != null) merged.min_value = merged.min_value == null ? f.min_value : Math.min(Number(merged.min_value), Number(f.min_value));
    if (f.max_value != null) merged.max_value = merged.max_value == null ? f.max_value : Math.max(Number(merged.max_value), Number(f.max_value));
    if (Array.isArray(prev.options) && Array.isArray(f.options)) {
      const seen = new Set(prev.options.map((o) => String(o.value)));
      const extra = f.options.filter((o) => !seen.has(String(o.value)));
      merged.options = prev.options.concat(extra);
    }
    merged.is_required = prev.is_required || f.is_required;
    byKey.set(f.key, merged);
  }
  const result = [...byKey.values()].sort(
    (a, b) => a.sort_order - b.sort_order || a.label.localeCompare(b.label, 'ru')
  );

  res.json({
    category: { id: cat.id, name: cat.name, slug: cat.slug },
    filters: result.map((f) => ({
      ...f,
      min_value: f.min_value == null ? null : Number(f.min_value),
      max_value: f.max_value == null ? null : Number(f.max_value),
    })),
    is_leaf: childTotal === 0,
    subcategories_count: childTotal,
  });
}));

// Инвалидация кэша категорий при любом изменении (POST/PATCH/DELETE).
function invalidateCategories() {
  cache.del('categories:tree');
  invalidateClassificationCache();
}

// POST /api/categories (admin)
router.post(
  '/',
  auth,
  adminOnly,
  asyncHandler(async (req, res) => {
    const { name, slug, icon = 'Tag', parent_id = null, sort_order = 0, is_active = true } =
      req.body || {};
    if (!name) return res.status(400).json({ error: 'Название обязательно' });
    invalidateCategories();

    const finalSlug = slug || (await uniqueSlug(pool, 'categories', name));
    const { rows } = await pool.query(
      `INSERT INTO categories (name, slug, icon, parent_id, sort_order, is_active)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [name, finalSlug, icon, parent_id || null, sort_order, is_active]
    );
    res.status(201).json({ category: rows[0] });
  })
);

// PATCH /api/categories/:id (admin)
router.patch(
  '/:id',
  auth,
  adminOnly,
  asyncHandler(async (req, res) => {
    const { name, icon, parent_id, sort_order, is_active, slug, is_paid, has_safe_deal, required, filters } = req.body || {};
    const current = await pool.query('SELECT * FROM categories WHERE id = $1', [req.params.id]);
    if (current.rowCount === 0) return res.status(404).json({ error: 'Категория не найдена' });
    invalidateCategories();

    const row = current.rows[0];
    const fields = {
      name: name ?? row.name,
      icon: icon ?? row.icon,
      parent_id: parent_id === undefined ? row.parent_id : parent_id,
      sort_order: sort_order ?? row.sort_order,
      is_active: is_active ?? row.is_active,
      slug: slug ?? row.slug,
      is_paid: is_paid ?? row.is_paid,
      has_safe_deal: has_safe_deal ?? row.has_safe_deal,
      required: required ?? row.required,
      filters: filters ?? row.filters,
    };

    const { rows } = await pool.query(
      `UPDATE categories
       SET name=$1, icon=$2, parent_id=$3, sort_order=$4, is_active=$5, slug=$6,
           is_paid=$7, has_safe_deal=$8, required=$9, filters=$10
       WHERE id=$11 RETURNING *`,
      [fields.name, fields.icon, fields.parent_id, fields.sort_order, fields.is_active, fields.slug,
       fields.is_paid, fields.has_safe_deal, fields.required, fields.filters, req.params.id]
    );
    res.json({ category: rows[0] });
  })
);

// DELETE /api/categories/:id (admin)
router.delete(
  '/:id',
  auth,
  adminOnly,
  asyncHandler(async (req, res) => {
    await pool.query('DELETE FROM categories WHERE id = $1', [req.params.id]);
    invalidateCategories();
    res.json({ message: 'Категория удалена' });
  })
);

export default router;