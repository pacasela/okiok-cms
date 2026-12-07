/**
 * Unit-тесты чистых функций сценариев публикации.
 * Импорт идёт напрямую в scenarioShared.js — без БД и без React.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LEGACY_STEP_DEFS,
  normalizeScenarioConfig,
  mergeScenarioConfigs,
  legacyFallbackScenario,
  evaluateCondition,
  isVisibleByCondition,
  applyFieldRules,
} from '../server/lib/scenarioShared.js';

test('LEGACY_STEP_DEFS: ровно шесть шагов с ожидаемыми id', () => {
  assert.equal(LEGACY_STEP_DEFS.length, 6);
  assert.deepEqual(
    LEGACY_STEP_DEFS.map((s) => s.id),
    ['category', 'photos', 'content', 'details', 'contacts', 'review']
  );
});

test('legacyFallbackScenario: контракт /schema всегда содержит scenario', () => {
  const legacy = legacyFallbackScenario({
    categoryId: 'cat-1',
    categoryName: 'Категория',
    attributes: [],
  });
  assert.equal(legacy.scenario?.source, 'legacy');
  assert.equal(legacy.scenario?.category_id, 'cat-1');
  assert.equal(legacy.scenario?.version, 1);
  assert.equal(legacy.steps.length, 6);
  assert.ok(Array.isArray(legacy.groups));
  assert.ok(Array.isArray(legacy.photo_rules));
  assert.ok(Array.isArray(legacy.preview_sections));
});

test('normalizeScenarioConfig: пустой конфиг даёт валидную структуру', () => {
  const cfg = normalizeScenarioConfig({});
  assert.deepEqual(cfg.steps, []);
  assert.deepEqual(cfg.groups, []);
  assert.deepEqual(cfg.field_rules, {});
  assert.deepEqual(cfg.photo_rules, []);
  assert.deepEqual(cfg.preview_sections, []);
  assert.deepEqual(cfg.card_fields, []);
  assert.equal(cfg.version, 1);
});

test('normalizeScenarioConfig: шаги сортируются по order и отбрасывают disabled', () => {
  const cfg = normalizeScenarioConfig({
    steps: [
      { id: 'b', order: 20, title: 'B' },
      { id: 'a', order: 10, title: 'A' },
      { id: 'x', order: 5, enabled: false, title: 'X' },
      { id: 'b', order: 99, title: 'DUPLICATE' },
    ],
  });
  assert.deepEqual(cfg.steps.map((s) => s.id), ['a', 'b']);
  assert.equal(cfg.steps[0].title, 'A');
});

test('normalizeScenarioConfig: неизвестный kind заменяется на custom', () => {
  const cfg = normalizeScenarioConfig({ steps: [{ id: 's1', kind: 'weird' }] });
  assert.equal(cfg.steps[0].kind, 'custom');
});

test('normalizeScenarioConfig: поля groups/keys/photo_rules нормализуются', () => {
  const cfg = normalizeScenarioConfig({
    groups: [{ id: 'g1', label: 'Основное', keys: ['title', 'price'], order: 1 }],
    photo_rules: [
      { rule_key: 'facade', title: 'Фасад', min_count: 1, max_count: 3 },
      { rule_key: 'plan', title: 'План', min_count: 2 },
    ],
  });
  assert.deepEqual(cfg.groups[0].keys, ['title', 'price']);
  assert.equal(cfg.photo_rules[0].id, 'facade');
  assert.equal(cfg.photo_rules[0].min_count, 1);
  assert.equal(cfg.photo_rules[1].min_count, 2);
});

test('mergeScenarioConfigs: дочерний сценарий переопределяет родителя по id/key', () => {
  const parent = normalizeScenarioConfig({
    steps: [{ id: 'details', title: 'Детали', hint: 'Старый' }],
    field_rules: { area: { label: 'Старая площадь', required: true } },
    card_fields: ['area'],
  });
  const child = normalizeScenarioConfig({
    steps: [{ id: 'details', title: 'Параметры', hint: 'Новый' }],
    field_rules: { area: { label: 'Площадь' } },
  });
  const merged = mergeScenarioConfigs(parent, child);
  assert.equal(merged.steps.length, 1);
  assert.equal(merged.steps[0].title, 'Параметры');
  assert.equal(merged.steps[0].hint, 'Новый');
  // required из родителя сохраняется, если дочернее правило его не отменяет
  assert.equal(merged.field_rules.area.required, true);
  assert.equal(merged.field_rules.area.label, 'Площадь');
  assert.deepEqual(merged.card_fields, ['area']);
});

test('mergeScenarioConfigs: дочерние списки дополняют родительские', () => {
  const parent = normalizeScenarioConfig({
    steps: [{ id: 'a', order: 1 }, { id: 'b', order: 2 }],
    groups: [{ id: 'g1', keys: ['x'] }],
  });
  const child = normalizeScenarioConfig({
    steps: [{ id: 'c', order: 3 }],
    groups: [{ id: 'g1', keys: ['y'] }],
  });
  const merged = mergeScenarioConfigs(parent, child);
  assert.deepEqual(merged.steps.map((s) => s.id), ['a', 'b', 'c']);
  assert.deepEqual(merged.groups[0].keys, ['y']);
});

test('legacyFallbackScenario: возвращает шесть шагов и source=legacy', () => {
  const s = legacyFallbackScenario({
    categoryId: 'cat-1',
    attributes: [{ key: 'area', show_in_card: true }],
  });
  assert.equal(s.source, 'legacy');
  assert.equal(s.steps.length, 6);
  assert.equal(s.card_fields[0], 'area');
  assert.ok(s.preview_sections.length >= 3);
});

test('evaluateCondition: eq/neq/in и числовые операторы', () => {
  const values = { type: 'flat', rooms: 3, tags: ['new', 'center'] };
  assert.equal(evaluateCondition({ key: 'type', value: 'flat' }, values), true);
  assert.equal(evaluateCondition({ key: 'type', value: 'house' }, values), false);
  assert.equal(evaluateCondition({ key: 'type', op: 'neq', value: 'house' }, values), true);
  assert.equal(evaluateCondition({ key: 'tags', op: 'in', value: ['center', 'elite'] }, values), true);
  assert.equal(evaluateCondition({ key: 'rooms', op: 'gte', value: 3 }, values), true);
  assert.equal(evaluateCondition({ key: 'rooms', op: 'lt', value: 3 }, values), false);
  assert.equal(evaluateCondition({ key: 'missing', value: 'x' }, values), false);
});

test('evaluateCondition: eq без value требует непустое значение', () => {
  assert.equal(evaluateCondition({ key: 'type' }, { type: 'flat' }), true);
  assert.equal(evaluateCondition({ key: 'type' }, { type: '' }), false);
  assert.equal(evaluateCondition({ key: 'type' }, {}), false);
});

test('evaluateCondition: all/any/not и вложенные условия', () => {
  const values = { type: 'flat', rooms: 3 };
  assert.equal(evaluateCondition({
    all: [{ key: 'type', value: 'flat' }, { key: 'rooms', op: 'gte', value: 2 }],
  }, values), true);
  assert.equal(evaluateCondition({
    any: [{ key: 'type', value: 'house' }, { key: 'rooms', op: 'gte', value: 2 }],
  }, values), true);
  assert.equal(evaluateCondition({ not: { key: 'type', value: 'house' } }, values), true);
  assert.equal(evaluateCondition({ not: { key: 'type', value: 'flat' } }, values), false);
});

test('evaluateCondition: dictionary-значение как объект {id}', () => {
  const values = { brand: { id: 'brand-1', name: 'LADA' } };
  assert.equal(evaluateCondition({ key: 'brand', value: 'brand-1' }, values), true);
  assert.equal(evaluateCondition({ key: 'brand', value: 'brand-2' }, values), false);
});

test('evaluateCondition: пустое условие — всегда true', () => {
  assert.equal(evaluateCondition({}, {}), true);
  assert.equal(evaluateCondition(undefined, {}), true);
});

test('isVisibleByCondition: читает visible_when', () => {
  const step = { visible_when: { key: 'deal', value: 'sale' } };
  assert.equal(isVisibleByCondition(step, { deal: 'sale' }), true);
  assert.equal(isVisibleByCondition(step, { deal: 'rent' }), false);
  assert.equal(isVisibleByCondition({}, {}), true);
});

test('applyFieldRules: применяет только безопасные поля правила', () => {
  const defs = [
    { key: 'area', label: 'Площадь', is_required: false, unit: 'м²' },
    { key: 'rooms', label: 'Комнаты', is_required: false, unit: '' },
  ];
  const result = applyFieldRules(defs, {
    area: {
      label: 'Игнорируем', // label НЕ применяется — берётся из реестра
      required: true,
      unit: 'сот.',
      group_id: 'g1',
      step_id: 'params',
      visible_when: { key: 'type', value: 'land' },
      validate: { min: 1, max: 100 },
    },
  });
  assert.equal(result[0].is_required, true);
  assert.equal(result[0].unit, 'сот.');
  assert.equal(result[0].field_group, 'g1');
  assert.equal(result[0].step_id, 'params');
  assert.deepEqual(result[0].visibility_condition, { key: 'type', value: 'land' });
  assert.deepEqual(result[0].validation_rules, { min: 1, max: 100 });
  // label не переопределяется
  assert.equal(result[0].label, 'Площадь');
  // второе поле не изменилось
  assert.equal(result[1].is_required, false);
});

test('applyFieldRules: null/необъект не ломает функцию', () => {
  const defs = [{ key: 'area', is_required: false }];
  assert.deepEqual(applyFieldRules(defs, null), defs);
  assert.deepEqual(applyFieldRules(defs, undefined), defs);
});
