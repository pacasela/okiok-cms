import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getScenarioForCategory,
  resolveScenarioSchema,
  applyScenarioFieldRules,
  invalidateScenarioCache,
} from '../server/lib/scenario.js';

const CHILD = '11111111-1111-4111-8111-111111111111';
const PARENT = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';

function scenarioRow({ id, categoryId, config, isDefault = true, inherits = true, key = 'sale' }) {
  return {
    id,
    category_id: categoryId,
    scenario_key: key,
    version: 1,
    status: 'active',
    is_default: isDefault,
    inherit_parent: inherits,
    title: 'Сценарий',
    description: '',
    config,
  };
}

function fakeDb({ cat, rows = [] }) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.startsWith('SELECT id, path, parent_id FROM categories')) {
        return { rows: cat ? [cat] : [] };
      }
      if (sql.includes('FROM publication_scenarios s')) {
        return { rows };
      }
      if (sql.includes('FROM category_photo_rules')) {
        return { rows: [] };
      }
      return { rows: [] };
    },
  };
}

test('getScenarioForCategory: пустой id и отсутствующая категория дают null', async () => {
  assert.equal(await getScenarioForCategory(null, { db: fakeDb({ cat: null }) }), null);
  assert.equal(await getScenarioForCategory(CHILD, { db: fakeDb({ cat: null }) }), null);
});

test('getScenarioForCategory: наследует правила предка, дочерние имеют приоритет', async () => {
  invalidateScenarioCache();
  const cat = { id: CHILD, path: `/${PARENT}/${CHILD}`, parent_id: PARENT };
  const rows = [
    scenarioRow({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      categoryId: CHILD,
      config: {
        steps: [{ id: 'details', title: 'Параметры', order: 2 }],
        field_rules: { area: { label: 'Площадь' } },
      },
    }),
    scenarioRow({
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      categoryId: PARENT,
      config: {
        steps: [
          { id: 'category', title: 'Категория', order: 1 },
          { id: 'details', title: 'Родительские детали', order: 2 },
        ],
        field_rules: { area: { required: true } },
      },
    }),
  ];
  const db = fakeDb({ cat, rows });
  const resolved = await getScenarioForCategory(CHILD, { db });
  assert.equal(resolved.source, 'database');
  assert.deepEqual(resolved.steps.map((s) => s.id), ['category', 'details']);
  assert.equal(resolved.steps.find((s) => s.id === 'details').title, 'Параметры');
  assert.equal(resolved.field_rules.area.required, true);
  assert.equal(resolved.field_rules.area.label, 'Площадь');
});

test('getScenarioForCategory: результат кэшируется и сбрасывается invalidation', async () => {
  invalidateScenarioCache();
  const db = fakeDb({
    cat: { id: OTHER, path: `/${OTHER}`, parent_id: null },
    rows: [scenarioRow({
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      categoryId: OTHER,
      config: { steps: [{ id: 'content', title: 'Описание' }] },
    })],
  });
  const first = await getScenarioForCategory(OTHER, { db });
  const callsAfterFirst = db.calls.length;
  const second = await getScenarioForCategory(OTHER, { db });
  assert.deepEqual(second, first);
  assert.equal(db.calls.length, callsAfterFirst, 'второй вызов должен взять кэш');
  invalidateScenarioCache();
  await getScenarioForCategory(OTHER, { db });
  assert.ok(db.calls.length > callsAfterFirst, 'после invalidation запрос в БД вернулся');
});

test('resolveScenarioSchema: без таблиц сценариев возвращает legacy-сценарий', async () => {
  invalidateScenarioCache();
  const db = {
    async query() {
      const error = new Error('relation does not exist');
      error.code = '42P01';
      throw error;
    },
  };
  const schema = await resolveScenarioSchema(
    { id: CHILD, name: 'Тест' },
    [{ key: 'area', show_in_card: true }],
    { db }
  );
  assert.equal(schema.source, 'legacy');
  assert.equal(schema.steps.length, 6);
  assert.deepEqual(schema.card_fields, ['area']);
});

test('applyScenarioFieldRules: сервер применяет только безопасные правила', () => {
  const defs = [{ key: 'area', is_required: false, label: 'Площадь' }];
  const result = applyScenarioFieldRules(defs, { area: { required: true } });
  assert.equal(result[0].is_required, true);
  assert.equal(result[0].label, 'Площадь');
});
