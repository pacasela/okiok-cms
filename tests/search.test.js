import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escapeLike, normalizeSearchTerms, parseSynonyms } from '../server/lib/search.js';

test('escapeLike экранирует %, _ и \\', () => {
  assert.equal(escapeLike('50%_off\\'), '50\\%\\_off\\\\');
  assert.equal(escapeLike('обычный текст'), 'обычный текст');
  assert.equal(escapeLike(null), '');
});

test('normalizeSearchTerms разбивает по пунктуации и дедуплицирует', () => {
  assert.deepEqual(
    normalizeSearchTerms('Диван! кожаный, диван'),
    ['диван', 'кожаный']
  );
});

test('normalizeSearchTerms сохраняет цифры и дефисы', () => {
  assert.deepEqual(normalizeSearchTerms('iphone-15 128'), ['iphone-15', '128']);
});

test('normalizeSearchTerms ограничивает количество термов', () => {
  const terms = normalizeSearchTerms('один два три четыре пять шесть семь', { maxTerms: 5 });
  assert.equal(terms.length, 5);
});

test('normalizeSearchTerms отбрасывает короткие буквенные токены', () => {
  assert.deepEqual(normalizeSearchTerms('в у диван'), ['диван']);
});

test('parseSynonyms понимает текстовый формат', () => {
  const result = parseSynonyms('телефон = смартфон, мобильник\nавто = машина');
  assert.deepEqual(result.телефон, ['смартфон', 'мобильник']);
  assert.deepEqual(result.авто, ['машина']);
});

test('parseSynonyms понимает объект и дедуплицирует значения', () => {
  const result = parseSynonyms({ Телефон: ['Смартфон', 'смартфон'] });
  assert.deepEqual(result.телефон, ['смартфон']);
});

test('normalizeSearchTerms понимает «б/у» как «бу»', () => {
  assert.deepEqual(normalizeSearchTerms('б/у диван'), ['бу', 'диван']);
  assert.deepEqual(normalizeSearchTerms('Б.У. iPhone'), ['бу', 'iphone']);
});
