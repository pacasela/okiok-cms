/**
 * Чистые функции сценариев публикации — без БД, без кэша, без React.
 *
 * Для категории/подкатегории существует один сценарий. Сценарий описывает:
 *   - шаги (steps) и их порядок;
 *   - группы характеристик (groups) и их принадлежность шагам;
 *   - правила полей (field_rules): required/default/visible_when/validate;
 *   - правила фотографий (photo_rules);
 *   - структуру предпросмотра (preview_sections);
 *   - характеристики карточки (card_fields).
 *
 * Все функции детерминированы и могут тестироваться в node --test.
 */

const STEP_KINDS = new Set([
  'category', 'photos', 'content', 'details', 'attributes',
  'address', 'price', 'contacts', 'review', 'custom',
]);

/** Легаси-шаги. Используются ТОЛЬКО если в БД нет ни одного сценария. */
export const LEGACY_STEP_DEFS = [
  { id: 'category', kind: 'category', title: 'Категория', short: 'Раздел', hint: 'Выберите раздел — от него зависят параметры объявления.' },
  { id: 'photos', kind: 'photos', title: 'Фотографии', short: 'Фото', hint: 'Добавьте фотографии и, при желании, видео.' },
  { id: 'content', kind: 'content', title: 'Название и описание', short: 'Описание', hint: 'Расскажите о товаре так, чтобы его было легко найти.' },
  { id: 'details', kind: 'details', title: 'Характеристики и цена', short: 'Цена', hint: 'Заполните параметры категории и укажите стоимость.' },
  { id: 'contacts', kind: 'contacts', title: 'Город и контакты', short: 'Контакты', hint: 'Покупатели увидят ваш город и способ связи.' },
  { id: 'review', kind: 'review', title: 'Проверка', short: 'Публикация', hint: 'Проверьте объявление перед отправкой на модерацию.' },
];

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function asString(value, fallback = '') {
  return typeof value === 'string' ? value : fallback;
}

function uniqueById(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    if (!item || !item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

function sortByOrder(items) {
  return [...items].sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
}

/**
 * Нормализация конфигурации сценария. Гарантирует, что frontend получит
 * предсказуемую структуру даже из частично заполненной админкой JSON.
 */
export function normalizeScenarioConfig(raw, meta = {}) {
  const src = asObject(raw);
  const steps = sortByOrder(uniqueById(asArray(src.steps).map((s, i) => {
    const step = asObject(s);
    const kind = STEP_KINDS.has(step.kind) ? step.kind : 'custom';
    return {
      id: asString(step.id, `step_${i + 1}`),
      kind,
      title: asString(step.title || step.label, `Шаг ${i + 1}`),
      short: asString(step.short, asString(step.title || step.label, `Шаг ${i + 1}`)),
      hint: asString(step.hint, ''),
      order: Number(step.order) || 0,
      groups: asArray(step.groups).map(String),
      photo_rule_keys: asArray(step.photo_rule_keys || step.photo_rules).map(String),
      validation: asObject(step.validation),
      visible_when: asObject(step.visible_when),
      enabled: step.enabled !== false,
    };
  }))).filter((s) => s.enabled);

  const groups = sortByOrder(uniqueById(asArray(src.groups).map((g, i) => {
    const group = asObject(g);
    return {
      id: asString(group.id, `group_${i + 1}`),
      label: asString(group.label, ''),
      description: asString(group.description, ''),
      step_id: asString(group.step_id, ''),
      keys: asArray(group.keys || group.fields).map(String),
      order: Number(group.order) || 0,
      visible_when: asObject(group.visible_when),
      enabled: group.enabled !== false,
    };
  }))).filter((g) => g.enabled);

  const fieldRules = {};
  for (const [key, rule] of Object.entries(asObject(src.field_rules))) {
    fieldRules[String(key)] = {
      key: String(key),
      label: asString(asObject(rule).label, ''),
      required: asObject(rule).required === true,
      default: rule.default,
      unit: asString(asObject(rule).unit, ''),
      placeholder: asString(asObject(rule).placeholder, ''),
      visible_when: asObject(asObject(rule).visible_when),
      validate: asObject(asObject(rule).validate),
      step_id: asString(asObject(rule).step_id, ''),
      group_id: asString(asObject(rule).group_id, ''),
      show_in_card: asObject(rule).show_in_card,
      show_in_preview: asObject(rule).show_in_preview,
      preview_slot: asString(asObject(rule).preview_slot, ''),
      card_priority: asObject(rule).card_priority,
    };
  }

  const photoRules = sortByOrder(uniqueById(asArray(src.photo_rules).map((p, i) => {
    const rule = asObject(p);
    return {
      id: asString(rule.id || rule.rule_key, `photo_${i + 1}`),
      title: asString(rule.title, ''),
      description: asString(rule.description, ''),
      tip: asString(rule.tip, ''),
      is_required: rule.is_required === true,
      is_primary: rule.is_primary === true,
      min_count: Math.max(0, Number(rule.min_count) || 0),
      max_count: Math.max(1, Number(rule.max_count) || 1),
      order: Number(rule.order) || 0,
      enabled: rule.enabled !== false,
    };
  }))).filter((p) => p.enabled);

  const previewSections = sortByOrder(uniqueById(asArray(src.preview_sections).map((s, i) => {
    const section = asObject(s);
    return {
      id: asString(section.id, `section_${i + 1}`),
      title: asString(section.title, ''),
      step_id: asString(section.step_id, ''),
      keys: asArray(section.keys || section.fields).map(String),
      order: Number(section.order) || 0,
      enabled: section.enabled !== false,
    };
  }))).filter((s) => s.enabled);

  return {
    scenario_id: asString(src.scenario_id || meta.scenario_key, ''),
    category_id: asString(src.category_id || meta.category_id, ''),
    version: Number(src.version || meta.version) || 1,
    title: asString(src.title, ''),
    description: asString(src.description, ''),
    inherit_parent: src.inherit_parent !== false,
    steps,
    groups,
    field_rules: fieldRules,
    validation_rules: asArray(src.validation_rules),
    photo_rules: photoRules,
    preview_sections: previewSections,
    card_fields: asArray(src.card_fields).map(String),
  };
}

/**
 * Наследование: дочерний сценарий переопределяет шаги/группы/поля родителя
 * по стабильному id/key, но может просто добавлять свои элементы.
 */
export function mergeScenarioConfigs(parent, child) {
  if (!parent) return child;
  if (!child) return parent;
  const parentCfg = normalizeScenarioConfig(parent);
  const childCfg = normalizeScenarioConfig(child);

  // field_rules мержим с учётом того, что вызывающая сторона передаёт уже нормализованные
  // конфиги: `required: false` там может быть значением по умолчанию, а не
  // явным снятием обязательности. Поэтому true наследуется от родителя,
  // остальные атрибуты — child переопределяет только если они непустые.
  const mergedFieldRules = {};
  const allRuleKeys = new Set([
    ...Object.keys(parentCfg.field_rules),
    ...Object.keys(childCfg.field_rules),
  ]);
  for (const key of allRuleKeys) {
    const p = asObject(parentCfg.field_rules[key]);
    const c = asObject(childCfg.field_rules[key]);
    mergedFieldRules[key] = {
      ...p,
      ...c,
      key,
      required: c.required === true ? true : p.required === true,
      label: c.label || p.label || '',
      unit: c.unit || p.unit || '',
      step_id: c.step_id || p.step_id || '',
      group_id: c.group_id || p.group_id || '',
      validate: Object.keys(asObject(c.validate)).length ? c.validate : (p.validate ?? {}),
      visible_when: Object.keys(asObject(c.visible_when)).length ? c.visible_when : (p.visible_when ?? {}),
    };
  }

  const mergeById = (a, b) => {
    const map = new Map();
    for (const item of a) map.set(item.id, item);
    for (const item of b) {
      const prev = map.get(item.id) ?? {};
      map.set(item.id, {
        ...prev,
        ...item,
        keys: item.keys?.length ? item.keys : (prev.keys ?? []),
        title: item.title || prev.title || '',
        hint: item.hint || prev.hint || '',
      });
    }
    return [...map.values()];
  };

  return normalizeScenarioConfig({
    ...parentCfg,
    ...childCfg,
    steps: mergeById(parentCfg.steps, childCfg.steps),
    groups: mergeById(parentCfg.groups, childCfg.groups),
    photo_rules: mergeById(parentCfg.photo_rules, childCfg.photo_rules),
    preview_sections: mergeById(parentCfg.preview_sections, childCfg.preview_sections),
    field_rules: mergedFieldRules,
    validation_rules: [...parentCfg.validation_rules, ...childCfg.validation_rules],
    card_fields: childCfg.card_fields.length ? childCfg.card_fields : parentCfg.card_fields,
  });
}

/** Легаси-совместимый сценарий: прежние шесть шагов и плоский список полей. */
export function legacyFallbackScenario({ categoryId = '', categoryName = '', attributes = [] } = {}) {
  const config = normalizeScenarioConfig({
    scenario_id: 'legacy_default',
    category_id: categoryId,
    version: 1,
    title: 'Универсальная публикация',
    steps: LEGACY_STEP_DEFS,
    groups: [],
    field_rules: {},
    photo_rules: [],
    preview_sections: [
      { id: 'main', title: 'Основная информация', step_id: 'content', keys: ['title', 'description'], order: 10 },
      { id: 'params', title: 'Характеристики', step_id: 'details', keys: attributes.map((a) => a.key), order: 20 },
      { id: 'price', title: 'Цена', step_id: 'details', keys: ['price'], order: 30 },
      { id: 'contacts', title: 'Контакты', step_id: 'contacts', keys: ['city', 'district', 'phone'], order: 40 },
    ],
    card_fields: attributes.filter((a) => a.show_in_card).slice(0, 3).map((a) => a.key),
  });
  return {
    ...config,
    // Контракт /schema обязан возвращать scenario и для legacy-категорий:
    // клиенты читают scenario.version/source, а JSON.stringify выбрасывает
    // undefined. Без этого ключа ответ считался неполным.
    scenario: {
      scenario_id: config.scenario_id,
      category_id: categoryId,
      version: config.version,
      title: config.title,
      description: config.description,
      source: 'legacy',
      resolved_from: categoryId,
      inherit_parent: config.inherit_parent,
    },
    source: 'legacy',
    resolved_from: categoryId,
  };
}

/**
 * Вычисление условия отображения. Поддерживаются формы:
 *   { key, value }                  — равно (регистронезависимо)
 *   { key, op: 'eq'|'neq'|'in'|'gt'|'lt'|'gte'|'lte', value }
 *   { all: [ ...conditions ] }
 *   { any: [ ...conditions ] }
 *   { not: { ...condition } }
 */
export function evaluateCondition(condition, values = {}) {
  const c = asObject(condition);
  if (!Object.keys(c).length) return true;

  if (Array.isArray(c.all)) return c.all.every((part) => evaluateCondition(part, values));
  if (Array.isArray(c.any)) return c.any.some((part) => evaluateCondition(part, values));
  if (c.not && typeof c.not === 'object') return !evaluateCondition(c.not, values);
  if (!c.key) return true;

  const raw = values?.[c.key];
  const list = Array.isArray(raw) ? raw.map((v) => String(v?.id ?? v?.value ?? v)) : [String(raw?.id ?? raw?.value ?? raw ?? '')];
  const hasValue = list.some((v) => v !== '');
  const op = asString(c.op, 'eq');
  const expected = c.value;

  if (op === 'eq') {
    if (expected === undefined || expected === null || expected === '') return hasValue;
    return list.some((v) => v.toLowerCase() === String(expected).toLowerCase());
  }
  if (op === 'neq') return !list.some((v) => v.toLowerCase() === String(expected ?? '').toLowerCase());
  if (op === 'in') {
    const wanted = asArray(expected).map((v) => String(v).toLowerCase());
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

/** Видимость шага/группы/поля по условию сценария. */
export function isVisibleByCondition(item, values) {
  const cond = asObject(asObject(item).visible_when);
  if (!Object.keys(cond).length) return true;
  return evaluateCondition(cond, values);
}

/** Применяет field_rules к определениям характеристик (только безопасные поля). */
export function applyFieldRules(defs, fieldRules = {}) {
  if (!fieldRules || typeof fieldRules !== 'object') return defs;
  return defs.map((def) => {
    const rule = asObject(fieldRules[def.key]);
    if (!Object.keys(rule).length) return def;
    return {
      ...def,
      is_required: rule.required === true ? true : def.is_required,
      unit: rule.unit || def.unit,
      field_group: rule.group_id || def.field_group,
      step_id: rule.step_id || def.step_id,
      show_in_card: typeof rule.show_in_card === 'boolean' ? rule.show_in_card : def.show_in_card,
      show_in_preview: typeof rule.show_in_preview === 'boolean' ? rule.show_in_preview : def.show_in_preview,
      preview_slot: rule.preview_slot || def.preview_slot,
      card_priority: Number.isFinite(Number(rule.card_priority))
        ? Number(rule.card_priority)
        : def.card_priority,
      visibility_condition: Object.keys(asObject(rule.visible_when)).length
        ? rule.visible_when
        : def.visibility_condition,
      validation_rules: Object.keys(asObject(rule.validate)).length
        ? rule.validate
        : def.validation_rules,
    };
  });
}
