import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeVin,
  normalizeStateNumber,
  normalizeDate,
  asArray,
  optionValues,
  isFieldVisible,
  maskSensitive,
} from '../server/lib/classificationShared.js';

test('normalizeVin: принимает 17 символов, приводит к верхнему регистру', () => {
  assert.equal(normalizeVin(' 1hgcm82633a004352 '), '1HGCM82633A004352');
  assert.equal(normalizeVin('1HG-CM82 633A004352'), '1HGCM82633A004352');
  assert.equal(normalizeVin('1HGCM82633A00435'), null);
  assert.equal(normalizeVin(null), null);
});

test('normalizeStateNumber: российский формат и серия', () => {
  assert.equal(normalizeStateNumber('а123вс77'), 'А123ВС77');
  assert.equal(normalizeStateNumber('A123BC77'), 'A123BC77');
  assert.equal(normalizeStateNumber('123АВС77'), null);
});

test('normalizeDate: только ISO YYYY-MM-DD', () => {
  assert.equal(normalizeDate(' 2026-11-19 '), '2026-11-19');
  assert.equal(normalizeDate('19.11.2026'), null);
  assert.equal(normalizeDate(undefined), null);
});

test('asArray / optionValues: нормализация списков', () => {
  assert.deepEqual(asArray(null), []);
  assert.deepEqual(asArray('x'), ['x']);
  assert.deepEqual(asArray([1, 2]), [1, 2]);
  assert.deepEqual(optionValues({ options: [{ value: 'a' }, { value: '' }, null] }), ['a']);
  assert.deepEqual(optionValues(null), []);
});

test('isFieldVisible: depends_on учитывает объекты и массивы значений', () => {
  const def = {
    key: 'model',
    depends_on: [{ key: 'brand', value: 'lada' }],
  };
  assert.equal(isFieldVisible(def, { brand: [{ id: 'lada' }] }), true);
  assert.equal(isFieldVisible(def, { brand: 'LADA' }), true);
  assert.equal(isFieldVisible(def, { brand: ' Toyota ' }), false);
  assert.equal(isFieldVisible(def, {}), false);
});

test('isFieldVisible: visibility_condition сценария может скрыть поле', () => {
  const def = {
    key: 'rooms',
    visibility_condition: { key: 'deal', value: 'sale' },
  };
  assert.equal(isFieldVisible(def, { deal: 'sale' }), true);
  assert.equal(isFieldVisible(def, { deal: 'rent' }), false);
});

test('maskSensitive: покупателю видны только хвост VIN/номера', () => {
  const vin = maskSensitive('vin', '1HGCM82633A004352');
  assert.equal(vin.slice(-4), '4352');
  assert.ok(vin.startsWith('•'));
  assert.equal(maskSensitive('vin', '1HGCM82633A004352').length, 17);
  const number = maskSensitive('state_number', 'А123ВС77');
  assert.equal(number[0], 'А');
  assert.ok(number.includes('•••'));
  assert.equal(maskSensitive('other', 'secret'), '••••');
});
