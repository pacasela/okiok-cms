import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, client, uniqueEmail, integrationOpts } from './harness.js';

// Сервер поднимается один раз на файл и гарантированно гасится в конце,
// иначе node --test не завершится (открытый дочерний процесс).
after(() => stopServer());

test('listings: владелец может править, чужой — нет (IDOR)', integrationOpts, async (t) => {
  await startServer();
  t.after(() => stopServer());

  const owner = client();
  const stranger = client();
  await owner.post('/auth/register', { email: uniqueEmail('it-owner'), password: 'TestPass12345', name: 'Owner' });
  await stranger.post('/auth/register', { email: uniqueEmail('it-stranger'), password: 'TestPass12345', name: 'Stranger' });

  const created = await owner.post('/listings', { title: 'IT listing ' + Date.now() });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const id = created.data.listing.id;
  assert.ok(id);

  // Чужой пользователь не может изменить или удалить объявление.
  const strangerPatch = await stranger.patch(`/listings/${id}`, { title: 'hacked' });
  assert.ok([403, 404].includes(strangerPatch.status), `чужой PATCH: ${strangerPatch.status}`);

  const strangerDelete = await stranger.del(`/listings/${id}`);
  assert.ok([403, 404].includes(strangerDelete.status), `чужой DELETE: ${strangerDelete.status}`);

  // Владелец может отредактировать.
  const ownerPatch = await owner.patch(`/listings/${id}`, { title: 'IT listing updated' });
  assert.equal(ownerPatch.status, 200, JSON.stringify(ownerPatch.data));

  // Аноним не может удалить.
  const anon = client();
  const anonDelete = await anon.del(`/listings/${id}`);
  assert.equal(anonDelete.status, 401);

  // Владелец удаляет.
  const ownerDelete = await owner.del(`/listings/${id}`);
  assert.ok([200, 204].includes(ownerDelete.status), `владелец DELETE: ${ownerDelete.status}`);
});

test('listings: объявление без title отклоняется', integrationOpts, async (t) => {
  await startServer();
  t.after(() => stopServer());

  const c = client();
  await c.post('/auth/register', { email: uniqueEmail('it-notitle'), password: 'TestPass12345', name: 'NoTitle' });
  const res = await c.post('/listings', { description: 'без названия' });
  assert.equal(res.status, 400);
});

test('listings: аноним не может создать объявление', integrationOpts, async () => {
  await startServer();
  const anon = client();
  const res = await anon.post('/listings', { title: 'anon' });
  assert.equal(res.status, 401);
});
