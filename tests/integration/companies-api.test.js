import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, client, uniqueEmail, integrationOpts, withDb } from './harness.js';

after(() => stopServer());

test('companies: права владельца, модератора и постороннего', integrationOpts, async () => {
  await startServer();

  const owner = client();
  const stranger = client();
  const moderator = client();

  const ownerReg = await owner.post('/auth/register', {
    email: uniqueEmail('it-co-owner'), password: 'TestPass12345', name: 'Owner',
  });
  await stranger.post('/auth/register', { email: uniqueEmail('it-co-stranger'), password: 'TestPass12345', name: 'Stranger' });
  const modReg = await moderator.post('/auth/register', { email: uniqueEmail('it-co-mod'), password: 'TestPass12345', name: 'Mod' });
  const modId = modReg.data.user.id;

  const created = await owner.post('/companies', { name: 'IT Company ' + Date.now() });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const companyId = created.data.company?.id ?? created.data.id;
  assert.ok(companyId);

  // Посторонний не может менять компанию.
  const strangerPatch = await stranger.patch(`/companies/${companyId}`, { description: 'hacked' });
  assert.ok([403, 404].includes(strangerPatch.status), `чужой PATCH: ${strangerPatch.status}`);

  // Владелец может.
  const ownerPatch = await owner.patch(`/companies/${companyId}`, { description: 'Настоящее описание' });
  assert.equal(ownerPatch.status, 200, JSON.stringify(ownerPatch.data));

  // Модератор компании (без права вести объявления) не может создать товар.
  await withDb((db) =>
    db.query(
      `INSERT INTO company_members (company_id, user_id, role, can_manage_listings)
       VALUES ($1, $2, 'moderator', false)`,
      [companyId, modId]
    )
  );
  const categoryId = await withDb((db) =>
    db.query('SELECT id FROM categories LIMIT 1').then((r) => r.rows[0].id)
  );

  const modCreate = await moderator.post('/listings', {
    title: 'Товар модератора', company_id: companyId, category_id: categoryId,
  });
  assert.equal(modCreate.status, 403, `модератор без права: ${modCreate.status}`);

  // После выдачи права can_manage_listings модератор может вести товары.
  await withDb((db) =>
    db.query(`UPDATE company_members SET can_manage_listings = true WHERE company_id = $1 AND user_id = $2`, [companyId, modId])
  );
  const modCreate2 = await moderator.post('/listings', {
    title: 'Товар модератора 2', company_id: companyId, category_id: categoryId,
  });
  assert.equal(modCreate2.status, 201, JSON.stringify(modCreate2.data));

  // Посторонний не может публиковать от имени компании.
  const strangerCreate = await stranger.post('/listings', {
    title: 'Чужой товар', company_id: companyId, category_id: categoryId,
  });
  assert.equal(strangerCreate.status, 403);

  // Удаление компании: модератору запрещено, владельцу разрешено.
  const modDelete = await moderator.del(`/companies/${companyId}`);
  assert.equal(modDelete.status, 403);
  const ownerDelete = await owner.del(`/companies/${companyId}`);
  assert.equal(ownerDelete.status, 200, JSON.stringify(ownerDelete.data));
});
