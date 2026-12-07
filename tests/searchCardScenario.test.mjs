import test from 'node:test';
import assert from 'node:assert/strict';
import { importSource } from './_bundle.mjs';

const { buildPreviewSections, cardAttributes } = await importSource(
  'src/features/classification/scenario.ts'
);

const schema = {
  attributes: [
    { key: 'area', label: 'Площадь', type: 'number', unit: 'м²', show_in_preview: true, preview_slot: 'main', show_in_card: true, card_priority: 2 },
    { key: 'price', label: 'Цена', type: 'number', unit: '₽', show_in_preview: true, preview_slot: 'main', show_in_card: true, card_priority: 1 },
    { key: 'hidden', label: 'Скрытое', type: 'text', show_in_preview: false },
    { key: 'extra', label: 'Доп.', type: 'select', options: [{ value: 'x', label: 'Икс' }], show_in_preview: true },
  ],
  preview_sections: [
    { id: 'main', title: 'Основное', order: 2 },
    { id: 'extra', title: 'Дополнительно', order: 1 },
  ],
  card_fields: ['area', 'price', 'hidden', 'extra'],
};

test('buildPreviewSections: секции сортируются по order, пустые отбрасываются', () => {
  const sections = buildPreviewSections(schema, {
    area: '50', price: '1000', extra: 'x', hidden: 'секрет',
  });
  assert.deepEqual(sections.map((s) => s.id), ['extra', 'main']);
  assert.deepEqual(sections[0].rows.map((r) => r.key), ['extra']);
  assert.equal(sections[0].rows[0].value, 'Икс');
  // Поля без preview_slot попадают во все секции — это текущее поведение сценария.
  assert.deepEqual(sections[1].rows.map((r) => r.key), ['area', 'price', 'extra']);
  assert.ok(!sections.some((s) => s.rows.some((r) => r.key === 'hidden')));
});

test('buildPreviewSections: без схемы и без значений — пусто', () => {
  assert.deepEqual(buildPreviewSections(null, {}), []);
  assert.deepEqual(buildPreviewSections(schema, {}), []);
});

test('cardAttributes: card_fields задают состав, card_priority — порядок, максимум 3', () => {
  const attrs = cardAttributes(schema);
  assert.deepEqual(attrs.map((a) => a.key), ['price', 'area', 'hidden']);
});

test('cardAttributes: без card_fields берутся поля с show_in_card', () => {
  const attrs = cardAttributes({ attributes: schema.attributes });
  assert.deepEqual(attrs.map((a) => a.key), ['price', 'area']);
});
