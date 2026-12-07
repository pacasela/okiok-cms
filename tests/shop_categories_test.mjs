// Магазин компании: категории, привязка товаров, публичная витрина.
//
// Как и shop_rotation_test.mjs, всё делает внутри одной транзакции и
// откатывает её — скрипт можно запускать на боевой БД без изменения данных.
// Миграция 102 применяется ВНУТРИ этой транзакции (она идемпотентна), поэтому
// тест работает и до ручного накатывания миграции, и после неё. После
// ROLLBACK схема возвращается в исходное состояние — миграция НЕ применяется.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pool from '../server/db.js';
import {
  normalizeCategorySlug,
  canManageCompanyShop,
} from '../server/routes/companies.js';
import { resolveCompanyCategoryForListing } from '../server/routes/listings.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationSql = fs.readFileSync(
  path.join(here, '..', 'db', 'migrations', '102_company_categories.sql'),
  'utf8'
);

const client = await pool.connect();
const ok = (name, cond, extra = '') =>
  console.log((cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' :: ' + extra : ''));
let failed = false;
const check = (n, c, e = '') => {
  if (!c) failed = true;
  ok(n, c, e);
};

try {
  await client.query('BEGIN');

  // --- схема 102 внутри транзакции ---
  await client.query(migrationSql);
  const table = (await client.query(
    `SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'company_categories'`
  )).rowCount;
  const column = (await client.query(
    `SELECT 1 FROM information_schema.columns
      WHERE table_name = 'listings' AND column_name = 'company_category_id'`
  )).rowCount;
  check('migration creates company_categories', table === 1);
  check('migration creates listings.company_category_id', column === 1);

  const ts = Date.now();
  const u = (await client.query(
    `INSERT INTO profiles (email, name) VALUES ($1, $2) RETURNING id`,
    [`__shopcat_owner_${ts}@test.local`, 'ShopCat owner']
  )).rows[0].id;
  const moderator = (await client.query(
    `INSERT INTO profiles (email, name) VALUES ($1, $2) RETURNING id`,
    [`__shopcat_mod_${ts}@test.local`, 'ShopCat moderator']
  )).rows[0].id;
  const stranger = (await client.query(
    `INSERT INTO profiles (email, name) VALUES ($1, $2) RETURNING id`,
    [`__shopcat_other_${ts}@test.local`, 'ShopCat stranger']
  )).rows[0].id;
  const globalCategory = (await client.query('SELECT id FROM categories LIMIT 1')).rows[0].id;

  const mkCompany = async (suffix, ownerId) => (await client.query(
    `INSERT INTO companies (user_id, name, slug, status, is_active)
     VALUES ($1, $2, $3, 'active', true) RETURNING *`,
    [ownerId, `ShopCat ${suffix}`, `__shopcat_${suffix}_${ts}`]
  )).rows[0];
  const company = await mkCompany('main', u);
  const otherCompany = await mkCompany('other', stranger);
  await client.query(
    `INSERT INTO company_members (company_id, user_id, role)
     VALUES ($1, $2, 'moderator')`,
    [company.id, moderator]
  );

  // Дефолтные категории НЕ должны создаваться сами собой.
  const initial = (await client.query(
    'SELECT count(*)::int AS n FROM company_categories WHERE company_id = $1',
    [company.id]
  )).rows[0].n;
  check('no default categories seeded automatically', initial === 0, `count=${initial}`);

  // --- валидация слага (та же функция, что и в CRUD-роуте) ---
  check('slug normalization', normalizeCategorySlug('  Электроника!  ') === 'elektronika',
    normalizeCategorySlug('  Электроника!  '));
  check('slug fallback from name', normalizeCategorySlug('', 'Хиты продаж') === 'hity-prodazh',
    normalizeCategorySlug('', 'Хиты продаж'));

  // --- CRUD категорий ---
  const inserted = [];
  for (const [name, slug, order] of [
    ['Электроника', 'electronics', 10],
    ['Одежда', 'clothes', 20],
    ['Скидки', 'sale', 30],
  ]) {
    const r = await client.query(
      `INSERT INTO company_categories (company_id, name, slug, sort_order)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [company.id, name, slug, order]
    );
    inserted.push(r.rows[0]);
  }
  check('category CRUD: insert', inserted.length === 3 && inserted[2].slug === 'sale');

  const updated = (await client.query(
    `UPDATE company_categories
        SET name = $1, slug = $2, sort_order = $3, is_active = false, updated_at = now()
      WHERE id = $4 AND company_id = $5 RETURNING *`,
    ['Распродажа', 'sale-new', 35, inserted[2].id, company.id]
  )).rows[0];
  check('category CRUD: update',
    updated?.slug === 'sale-new' && updated.sort_order === 35 && updated.is_active === false);

  // Уникальность — в пределах компании. Ожидаемая ошибка VALUES должна
  // идти в SAVEPOINT, иначе она прервёт всю транзакцию теста.
  let dupErr = null;
  await client.query('SAVEPOINT dup_slug');
  try {
    await client.query(
      `INSERT INTO company_categories (company_id, name, slug) VALUES ($1, $2, $3)`,
      [company.id, 'Дубль', 'electronics']
    );
  } catch (e) { dupErr = e; }
  await client.query('ROLLBACK TO SAVEPOINT dup_slug');
  await client.query('RELEASE SAVEPOINT dup_slug');
  check('duplicate slug in same company rejected', dupErr?.code === '23505', dupErr?.code || 'no error');

  const sameSlugElsewhere = (await client.query(
    `INSERT INTO company_categories (company_id, name, slug)
     VALUES ($1, $2, $3) RETURNING id`,
    [otherCompany.id, 'Электроника другой компании', 'electronics']
  )).rows[0];
  check('same slug allowed in another company', !!sameSlugElsewhere?.id);
  // Возвращаем «живую» категорию для дальнейших проверок.
  await client.query(
    `UPDATE company_categories SET is_active = true, name = 'Скидки', slug = 'sale', sort_order = 30
      WHERE id = $1`,
    [updated.id]
  );

  // --- права на управление (owner / moderator / admin / чужой) ---
  check('rights: company.user_id is owner',
    await canManageCompanyShop(company, u, false, client) === true);
  check('rights: moderator allowed',
    await canManageCompanyShop(company, moderator, false, client) === true);
  check('rights: stranger denied',
    await canManageCompanyShop(company, stranger, false, client) === false);
  check('rights: admin allowed',
    await canManageCompanyShop(company, stranger, true, client) === true);

  // --- валидация привязки товара к категории ---
  check('category resolve: own category',
    await resolveCompanyCategoryForListing(inserted[0].id, company.id, client) === inserted[0].id);
  check('category resolve: empty value unassigns',
    await resolveCompanyCategoryForListing(null, company.id, client) === null);
  let foreignErr = null;
  try {
    await resolveCompanyCategoryForListing(sameSlugElsewhere.id, company.id, client);
  } catch (e) { foreignErr = e; }
  check('category resolve: foreign company rejected',
    foreignErr?.publicMessage === 'Категория не принадлежит этой компании',
    foreignErr?.publicMessage || 'no error');
  let badUuidErr = null;
  try {
    await resolveCompanyCategoryForListing('not-a-uuid', company.id, client);
  } catch (e) { badUuidErr = e; }
  check('category resolve: bad uuid rejected', badUuidErr?.status === 400);

  // --- товары: обычный, шопс-товар и неодобренный по статусу ---
  const mkListing = async (suffix, opts = {}) => (await client.query(
    `INSERT INTO listings
       (title, slug, user_id, category_id, company_id, status, is_shop_product, price, company_category_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
    [
      `Товар ${suffix}`, `__shopcat_listing_${suffix}_${ts}`, u, globalCategory, company.id,
      opts.status || 'active', opts.isShop === true, opts.price ?? 100,
      opts.categoryId ?? null,
    ]
  )).rows[0];
  const regular = await mkListing('regular', { categoryId: inserted[0].id, price: 500 });
  const shopProduct = await mkListing('shop', { categoryId: inserted[0].id, isShop: true });
  const pending = await mkListing('pending', { categoryId: inserted[0].id, status: 'pending' });
  const uncategorized = await mkListing('uncategorized', {});

  // Публичная выдача витрины (как в GET /companies/:id/products).
  const publicWhere = `WHERE l.company_id = $1
      AND l.is_shop_product = false
      AND l.status IN ('active', 'boosted')
      AND EXISTS (SELECT 1 FROM companies sc
                   WHERE sc.id = l.company_id AND sc.is_active = true AND sc.status = 'active')`;
  const categoryFilter = ` AND l.company_category_id IN (
      SELECT cc.id FROM company_categories cc
       WHERE cc.company_id = $1 AND cc.is_active = true
         AND (cc.slug = $2 OR cc.id::text = $2))`;
  const visible = (await client.query(
    `SELECT l.id, l.title, l.company_category_id, cc.name AS company_category_name,
            CASE WHEN l.is_featured AND l.featured_until > now() THEN true ELSE false END AS is_featured
       FROM listings l
       LEFT JOIN company_categories cc ON cc.id = l.company_category_id
       ${publicWhere}${categoryFilter}
       ORDER BY l.created_at DESC`,
    [company.id, 'electronics']
  )).rows;
  check('public products: filter by category slug',
    visible.length === 1 && visible[0].id === regular.id,
    JSON.stringify(visible.map((r) => r.title)));
  check('public products: category name serialized',
    visible[0]?.company_category_name === 'Электроника', visible[0]?.company_category_name);
  check('public products: shop products and pending hidden',
    !visible.some((r) => r.id === shopProduct.id || r.id === pending.id));
  check('public products: uncategorized hidden by filter',
    !visible.some((r) => r.id === uncategorized.id));

  const allVisible = (await client.query(
    `SELECT l.id FROM listings l ${publicWhere} ORDER BY l.created_at DESC`, [company.id]
  )).rows.map((r) => r.id);
  check('public products: default list excludes shop products and pending',
    allVisible.includes(regular.id) && allVisible.includes(uncategorized.id)
      && !allVisible.includes(shopProduct.id) && !allVisible.includes(pending.id),
    JSON.stringify(allVisible.map((id) => [regular, shopProduct, pending, uncategorized].findIndex((x) => x.id === id))));

  // Счётчик активных товаров в категории.
  const counts = (await client.query(
    `SELECT cc.slug,
            (SELECT count(*)::int FROM listings l
              WHERE l.company_category_id = cc.id
                AND l.is_shop_product = false
                AND l.status IN ('active', 'boosted')) AS products_count
       FROM company_categories cc
      WHERE cc.company_id = $1 AND cc.is_active = true
      ORDER BY cc.sort_order, cc.name`,
    [company.id]
  )).rows;
  check('category count: only active non-shop products',
    counts.find((r) => r.slug === 'electronics')?.products_count === 1
      && counts.find((r) => r.slug === 'clothes')?.products_count === 0,
    JSON.stringify(counts));
  check('category ordering by sort_order',
    counts[0]?.slug === 'electronics' && counts[1]?.slug === 'clothes',
    JSON.stringify(counts.map((r) => r.slug)));

  // --- снятие категории и каскад ON DELETE SET NULL ---
  await client.query(
    'UPDATE listings SET company_category_id = NULL WHERE id = $1', [regular.id]
  );
  check('unassign category',
    (await client.query('SELECT company_category_id FROM listings WHERE id = $1', [regular.id]))
      .rows[0].company_category_id === null);
  await client.query(
    'UPDATE listings SET company_category_id = $1 WHERE id = $2',
    [inserted[0].id, regular.id]
  );
  await client.query('DELETE FROM company_categories WHERE id = $1', [inserted[0].id]);
  const afterDelete = (await client.query(
    'SELECT company_category_id FROM listings WHERE id = $1', [regular.id]
  )).rows[0].company_category_id;
  check('delete category sets NULL, listing survives', afterDelete === null);
  check('listing still exists after category delete',
    (await client.query('SELECT 1 FROM listings WHERE id = $1', [regular.id])).rowCount === 1);
} finally {
  await client.query('ROLLBACK');
  client.release();
  await pool.end();
}
process.exit(failed ? 1 : 0);
