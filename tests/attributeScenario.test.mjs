import test from 'node:test';
import assert from 'node:assert/strict';
import { importSource } from './_bundle.mjs';

const scenario = await importSource('src/features/classification/scenario.ts');

test('stepsFromSchema: без сценария — шесть legacy-шагов', () => {
  const steps = scenario.stepsFromSchema(null);
  assert.deepEqual(steps.map((s) => s.id), [
    'category', 'photos', 'content', 'details', 'contacts', 'review',
  ]);
  assert.ok(steps[0].Icon, 'у шага должен быть иконка');
});

test('stepsFromSchema: шаги сценария мапируются в UI-тип', () => {
  const steps = scenario.stepsFromSchema({
    steps: [{ id: 'details', kind: 'attributes', title: 'Характеристики', hint: '' }],
  });
  assert.equal(steps.length, 1);
  assert.equal(steps[0].label, 'Характеристики');
  assert.equal(steps[0].short, 'Характеристики');
  assert.ok(steps[0].Icon, 'у шага должен быть иконка');
});

test('groupsForStep: объединяет step.groups и groups[].step_id, сортирует по order', () => {
  const schema = {
    groups: [
      { id: 'g2', label: 'Вторая', order: 2, step_id: 'details' },
      { id: 'g1', label: 'Первая', order: 1 },
    ],
  };
  const step = { id: 'details', groups: ['g1', 'missing'] };
  assert.deepEqual(scenario.groupsForStep(schema, step).map((g) => g.id), ['g1', 'g2']);
  assert.deepEqual(scenario.groupsForStep(null, step), []);
});

test('isStepVisible: читает visible_when сценария', () => {
  const step = { id: 'details', visible_when: { key: 'deal', value: 'rent' } };
  assert.equal(scenario.isStepVisible(step, { deal: 'rent' }), true);
  assert.equal(scenario.isStepVisible(step, { deal: 'sale' }), false);
});

test('formatFieldValue: switch, range, select и адрес', () => {
  assert.equal(scenario.formatFieldValue({ key: 's', type: 'switch' }, true), 'Да');
  assert.equal(scenario.formatFieldValue({ key: 's', type: 'checkbox' }, false), 'Нет');
  assert.equal(scenario.formatFieldValue({ key: 'a', type: 'number', unit: 'м²' }, { min: '10', max: '20' }),
    'от 10 до 20');
  assert.equal(scenario.formatFieldValue({
    key: 'brand', type: 'select', options: [{ value: 'lada', label: 'LADA' }],
  }, 'lada'), 'LADA');
  assert.ok(scenario.formatFieldValue({ key: 'addr', type: 'address' }, { city: 'Москва' }).includes('Москва'));
  assert.equal(scenario.formatFieldValue({ key: 'x', type: 'text' }, ''), '');
});
