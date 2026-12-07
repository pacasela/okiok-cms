import test from 'node:test';
import assert from 'node:assert/strict';
import {
  toApiFilters,
  fromApiFilters,
  toUrlFilters,
  fromUrlFilters,
  isEmptyValue,
  flatValues,
  withDependentReset,
} from '../src/features/classification/serialize.ts';

const defs = [
  { key: 'area', type: 'number', show_in_form: true },
  { key: 'checkbox', type: 'checkbox', show_in_form: true },
  { key: 'vin', type: 'text', sensitive_kind: 'vin', show_in_form: false },
];

test('toApiFilters: диапазоны, массивы и false сохраняются, пустоты отбрасываются', () => {
  const payload = toApiFilters({
    area: { min: '10', max: '80' },
    checkbox: false,
    tags: ['a', 'b'],
    empty: '',
    emptyArray: [],
    hidden: 'x',
  }, [...defs, { key: 'hidden', type: 'text', show_in_form: false }]);
  assert.deepEqual(payload.area, { min: '10', max: '80' });
  assert.equal(payload.checkbox, false);
  assert.deepEqual(payload.tags, ['a', 'b']);
  assert.ok(!('empty' in payload));
  assert.ok(!('emptyArray' in payload));
  assert.ok(!('hidden' in payload));
});

test('fromApiFilters: строковый boolean и защищённые поля', () => {
  const values = fromApiFilters({
    checkbox: 'false',
    area: { min: 5, max: null },
    vin: '1HGCM82633A004352',
    address: { city: 'Москва', extra: null },
  }, defs);
  assert.equal(values.checkbox, false);
  assert.deepEqual(values.area, { min: '5', max: undefined });
  assert.ok(!('vin' in values), 'sensitive_kind не должен попадать в форму');
  assert.deepEqual(values.address, { city: 'Москва' });
});

test('URL round-trip: false и range не теряются', () => {
  const params = toUrlFilters({ checkbox: false, area: { min: '10', max: '20' }, tags: ['a', 'b'] });
  assert.equal(params.get('filters[checkbox]'), 'false');
  assert.equal(params.get('filters[area_min]'), '10');
  assert.equal(params.get('filters[area_max]'), '20');
  const parsed = fromUrlFilters(params);
  assert.equal(parsed.checkbox, false);
  assert.deepEqual(parsed.area, { min: '10', max: '20' });
  assert.deepEqual(parsed.tags, ['a', 'b']);
  assert.deepEqual(fromUrlFilters(new URLSearchParams('q=test&filters[brand]=a')), { brand: 'a' });
});

test('isEmptyValue / flatValues: пустые и вложенные значения', () => {
  assert.equal(isEmptyValue(undefined), true);
  assert.equal(isEmptyValue([]), true);
  assert.equal(isEmptyValue({ min: '', max: '' }), true);
  assert.equal(isEmptyValue(false), false);
  assert.equal(isEmptyValue(0), false);
  assert.deepEqual(flatValues(['x', 'y']), ['x', 'y']);
  assert.deepEqual(flatValues({ country: 'RU' }), ['RU']);
});

test('withDependentReset: смена родителя сбрасывает всех потомков', () => {
  const cascade = [
    { key: 'brand' },
    { key: 'model', depends_on: [{ key: 'brand' }] },
    { key: 'generation', depends_on: [{ key: 'model' }] },
  ];
  const original = { brand: 'toyota', model: 'camry', generation: 'x', year: '2020' };
  const next = withDependentReset(cascade, original, 'brand', 'lada');
  assert.deepEqual(next, { brand: 'lada', year: '2020' });
  assert.equal(withDependentReset(cascade, original, 'brand', 'toyota'), original,
    'без изменений объект возвращается как есть');
  assert.deepEqual(withDependentReset(cascade, original, 'brand', undefined), { year: '2020' });
});
