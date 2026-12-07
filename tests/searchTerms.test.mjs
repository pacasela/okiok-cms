import test from 'node:test';
import assert from 'node:assert/strict';
import {
  escapeLike,
  normalizeSearchTerms,
  parseSynonyms,
  stringifySynonyms,
  expandTerm,
} from '../server/lib/search.js';

test('escapeLike экранирует спецсимволы LIKE', () => {
  assert.equal(escapeLike('50%_off\\'), '50\\%\\_off\\\\');
});

test('normalizeSearchTerms: нижний регистр, без дублей и мусора', () => {
  assert.deepEqual(normalizeSearchTerms('  iPhone-15, НОВЫЙ!!! iPhone-15 '), ['iphone-15', 'новый']);
});

test('normalizeSearchTerms: короткие слова отбрасываются, цифры остаются', () => {
  assert.deepEqual(normalizeSearchTerms('в на 15 квартира', { minLength: 3 }), ['15', 'квартира']);
});

test('normalizeSearchTerms ограничивает число слов', () => {
  assert.deepEqual(normalizeSearchTerms('один два три четыре пять шесть', { maxTerms: 3 }), [
    'один',
    'два',
    'три',
  ]);
});

test('parseSynonyms понимает JSON-объект и текст', () => {
  assert.deepEqual(parseSynonyms({ Телефон: ['Смартфон', 'смартфон'] }), {
    телефон: ['смартфон'],
  });
  assert.deepEqual(parseSynonyms('авто = машина, автомобиль\n\n= пусто'), {
    авто: ['машина', 'автомобиль'],
  });
});

test('stringifySynonyms возвращает редактируемый текст', () => {
  assert.equal(stringifySynonyms({ авто: ['машина'] }), 'авто = машина');
});

test('expandTerm работает в обе стороны', () => {
  const synonyms = { телефон: ['смартфон'] };
  assert.deepEqual(expandTerm('телефон', synonyms), ['телефон', 'смартфон']);
  assert.deepEqual(expandTerm('смартфон', synonyms), ['смартфон', 'телефон']);
  assert.deepEqual(expandTerm('квартира', synonyms), ['квартира']);
});
