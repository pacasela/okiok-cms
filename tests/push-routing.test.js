import { test, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-unit-tests-only-0123456789abcdef';

const { pickRuStoreTokensForDelivery } = await import('../server/rustorePush.js');
const { default: pool } = await import('../server/db.js');

after(async () => {
  await pool.end().catch(() => {});
});

const tokens = [
  { token: 'prod-token', project: 'prod' },
  { token: 'support-token', project: 'support' },
  { token: 'debug-token', project: 'debug' },
];

test('staff push: при установленном Support уходит только в support-проект', () => {
  const picked = pickRuStoreTokensForDelivery(tokens, { preferSupport: true, supportConfigured: true });
  assert.deepEqual(picked.map((t) => t.token), ['support-token']);
});

test('staff push: без support-токена уходит во все устройства (не теряется)', () => {
  const noSupport = tokens.filter((t) => t.project !== 'support');
  const picked = pickRuStoreTokensForDelivery(noSupport, { preferSupport: true, supportConfigured: true });
  assert.deepEqual(picked.map((t) => t.token), ['prod-token', 'debug-token']);
});

test('staff push: если support-проект не настроен на сервере — fallback на все токены', () => {
  const picked = pickRuStoreTokensForDelivery(tokens, { preferSupport: true, supportConfigured: false });
  assert.deepEqual(picked.map((t) => t.token), ['prod-token', 'support-token', 'debug-token']);
});

test('обычные пользовательские push не фильтруются даже при наличии Support', () => {
  const picked = pickRuStoreTokensForDelivery(tokens, { preferSupport: false, supportConfigured: true });
  assert.deepEqual(picked.map((t) => t.token), ['prod-token', 'support-token', 'debug-token']);
});

test('staff push: пустой/некорректный список токенов не ломает выбор', () => {
  assert.deepEqual(pickRuStoreTokensForDelivery(null, { preferSupport: true, supportConfigured: true }), []);
  assert.deepEqual(pickRuStoreTokensForDelivery([], { preferSupport: true, supportConfigured: true }), []);
});
