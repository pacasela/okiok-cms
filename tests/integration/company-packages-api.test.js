import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, client, uniqueEmail, integrationOpts, withDb } from './harness.js';

after(() => stopServer());

test('пакеты компаний: каталог без поштучных, состав пакета, SEO и продление', integrationOpts, async () => {
  await startServer();
  const owner = client();
  const reg = await owner.post('/auth/register', {
    email: uniqueEmail('it-pkg'), password: 'TestPass12345', name: 'Pkg Owner',
  });
  assert.equal(reg.status, 201, JSON.stringify(reg.data));
  const userId = reg.data.user.id;

  // 1. Публичный каталог отдаёт только individual и package.
  const catalog = await owner.get('/services');
  assert.equal(catalog.status, 200);
  const services = catalog.data.services ?? [];
  assert.ok(services.some((s) => s.code === 'pkg_basic' && s.target === 'package'));
  assert.ok(services.some((s) => s.code === 'pkg_advanced' && s.target === 'package'));
  assert.ok(services.some((s) => s.code === 'pkg_premium' && s.target === 'package'));
  assert.equal(services.some((s) => s.target === 'company'), false, 'поштучные company-услуги не продаются');
  assert.equal(services.some((s) => ['co_domain_rent', 'co_domain_buy'].includes(s.code)), false);
  const companyTarget = await owner.get('/services?target=company');
  assert.deepEqual(companyTarget.data.services ?? [], []);

  const matrix = await owner.get('/services/packages/matrix');
  assert.equal(matrix.status, 200);
  const advanced = matrix.data.packages.find((p) => p.code === 'pkg_advanced');
  assert.equal(advanced.features.ai_bot, true);
  assert.equal(advanced.features.shop_promo, true);
  assert.equal(advanced.features.seo, true);

  const pkgBasic = services.find((s) => s.code === 'pkg_basic');
  const pkgAdvanced = services.find((s) => s.code === 'pkg_advanced');
  const coSeo = await withDb((db) =>
    db.query("SELECT id FROM paid_services WHERE code = 'co_seo'").then((r) => r.rows[0]?.id)
  );

  const created = await owner.post('/companies', { name: 'IT Package ' + Date.now() });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const companyId = created.data.company?.id ?? created.data.id;
  assert.ok(companyId);

  // Баланс для покупки пакета.
  await withDb((db) => db.query('UPDATE profiles SET balance = 10000 WHERE id = $1', [userId]));

  // 2. Прямая покупка пакета через /services/buy и поштучной компании запрещена.
  const wrongBuy = await owner.post('/services/buy', { service_id: pkgBasic.id });
  assert.equal(wrongBuy.status, 400);
  const wrongCompany = await owner.post('/services/buy-company', { service_id: coSeo, company_id: companyId });
  assert.equal(wrongCompany.status, 400);

  // 3. Покупка pkg_advanced с SEO-slug создаёт реальные побочные эффекты.
  const slug = 'it-shop-' + Date.now().toString(36);
  const bought = await owner.post('/services/buy-company', {
    service_id: pkgAdvanced.id, company_id: companyId, seo_slug: slug,
  });
  assert.equal(bought.status, 200, JSON.stringify(bought.data));
  assert.equal(Number(bought.data.balance), 10000 - Number(pkgAdvanced.price));
  const parentId = bought.data.order.id;

  const children = await withDb((db) =>
    db.query(
      `SELECT cso.*, ps.code FROM company_service_orders cso
         JOIN paid_services ps ON ps.id = cso.service_id
        WHERE cso.parent_order_id = $1`,
      [parentId]
    ).then((r) => r.rows)
  );
  assert.equal(children.length, 6, ' pkg_advanced включает 6 дочерних услуг');
  assert.ok(children.every((c) => Number(c.price) === 0 && c.status === 'active'));
  assert.equal(children.find((c) => c.code === 'co_seo')?.seo_slug, slug);
  assert.equal(children.find((c) => c.code === 'co_verified')?.verification_fast_track, true);

  const promo = await withDb((db) =>
    db.query('SELECT * FROM company_shop_promotions WHERE company_id = $1', [companyId]).then((r) => r.rows[0])
  );
  assert.ok(promo && promo.order_id === parentId, 'реклама магазина активирована');

  // Публичный список услуг компании скрывает дочерние нулевые заказы.
  const list = await owner.get(`/services/company/${companyId}`);
  assert.equal(list.status, 200);
  const visible = list.data.orders ?? list.data.services ?? [];
  assert.ok(visible.some((o) => o.code === 'pkg_advanced' || o.service_id === pkgAdvanced.id));
  assert.equal(visible.some((o) => Number(o.price) === 0), false, 'дочерние услуги скрыты');

  // 4. Продление без seo_slug переиспользует текущий адрес и не дублирует состав.
  const renew = await owner.post('/services/buy-company', {
    service_id: pkgAdvanced.id, company_id: companyId,
  });
  assert.equal(renew.status, 200, JSON.stringify(renew.data));
  const renewedId = renew.data.order.id;
  assert.notEqual(renewedId, parentId);
  assert.equal(renew.data.order.seo_slug, slug);
  const oldMs = new Date(bought.data.order.expires_at).getTime();
  const newMs = new Date(renew.data.order.expires_at).getTime();
  assert.ok(newMs >= oldMs + 29 * 86400000, 'срок продлён, а не сброшен');

  const allChildren = await withDb((db) =>
    db.query('SELECT id FROM company_service_orders WHERE parent_order_id IN ($1, $2)', [parentId, renewedId])
      .then((r) => r.rows)
  );
  assert.equal(allChildren.length, 6, 'дочерние услуги не дублируются при продлении');

  // 5. Другой компании нельзя занять тот же активный SEO-slug.
  const other = client();
  const otherReg = await other.post('/auth/register', {
    email: uniqueEmail('it-pkg-other'), password: 'TestPass12345', name: 'Other Owner',
  });
  assert.equal(otherReg.status, 201, JSON.stringify(otherReg.data));
  const otherCreated = await other.post('/companies', { name: 'IT Other ' + Date.now() });
  assert.equal(otherCreated.status, 201, JSON.stringify(otherCreated.data));
  const otherCompanyId = otherCreated.data.company?.id ?? otherCreated.data.id;
  await withDb((db) => db.query('UPDATE profiles SET balance = 10000 WHERE id = $1', [otherReg.data.user.id]));
  const conflict = await other.post('/services/buy-company', {
    service_id: pkgAdvanced.id, company_id: otherCompanyId, seo_slug: slug,
  });
  assert.equal(conflict.status, 409);
});
