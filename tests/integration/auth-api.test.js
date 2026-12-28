import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, client, uniqueEmail, integrationOpts } from './harness.js';

// Сервер поднимается один раз на файл и гарантированно гасится в конце,
// иначе node --test не завершится (открытый дочерний процесс).
after(() => stopServer());

test('auth: регистрация → me → logout → 401', integrationOpts, async (t) => {
  await startServer();
  t.after(() => stopServer());

  const c = client();
  const email = uniqueEmail('it-auth');

  const reg = await c.post('/auth/register', {
    email,
    password: 'TestPass12345',
    name: 'IT User',
  });
  assert.equal(reg.status, 201, JSON.stringify(reg.data));
  assert.ok(reg.data.user?.id, 'регистрация возвращает пользователя');

  const me = await c.get('/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.data.user.email, email);

  const out = await c.post('/auth/logout');
  assert.ok([200, 204].includes(out.status), `logout: ${out.status}`);

  // Cookie остаётся в jar, но серверная сессия отозвана.
  const meAfter = await c.get('/auth/me');
  assert.equal(meAfter.status, 401);
});

test('auth: вход с неверным паролем отклоняется', integrationOpts, async (t) => {
  await startServer();
  t.after(() => stopServer());

  const c = client();
  const email = uniqueEmail('it-login-bad');
  await c.post('/auth/register', { email, password: 'TestPass12345', name: 'IT' });

  const fresh = client();
  const bad = await fresh.post('/auth/login', { email, password: 'wrong-password' });
  assert.equal(bad.status, 401);
});

test('auth: без cookie доступ к me запрещён', integrationOpts, async () => {
  await startServer();
  const anon = client();
  const me = await anon.get('/auth/me');
  assert.equal(me.status, 401);
});
