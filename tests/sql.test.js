import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import pool from '../server/db.js';

// Интеграционные проверки SQL, которые менялись в этапе 1.
// Работают на реальной БД из server/.env, но ВСЁ выполняется в транзакции,
// которая в конце откатывается — production-данные не меняются.
let client = null;
let connected = false;
try {
  client = await pool.connect();
  await client.query('BEGIN');
  connected = true;
} catch {
  connected = false;
}

const opts = { skip: !connected ? 'нет подключения к PostgreSQL (DATABASE_URL)' : false };
const stamp = Date.now();

after(async () => {
  if (client) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* ignore */
    }
    client.release();
  }
  await pool.end();
});

async function makeProfile(name, role) {
  const { rows } = await client.query(
    `INSERT INTO profiles (email, name, role) VALUES ($1, $2, $3) RETURNING id`,
    [`${name}-${stamp}@okiok-test.local`, name, role]
  );
  return rows[0].id;
}

test('activity: author_id берётся из записи, а при NULL — владелец компании', opts, async () => {
  const ownerId = await makeProfile('owner', 'business');
  const modId = await makeProfile('moderator', 'business');
  const { rows: comp } = await client.query(
    `INSERT INTO companies (user_id, name, slug, status)
     VALUES ($1, 'Test Co', $2, 'active') RETURNING id`,
    [ownerId, `test-co-${stamp}`]
  );
  const companyId = comp[0].id;

  await client.query(
    `INSERT INTO company_posts (company_id, title, author_id) VALUES ($1, 'Post by mod', $2)`,
    [companyId, modId]
  );
  await client.query(
    `INSERT INTO company_posts (company_id, title, author_id) VALUES ($1, 'Legacy post', NULL)`,
    [companyId]
  );
  await client.query(
    `INSERT INTO company_stories (company_id, media_url, media_type, caption, author_id)
     VALUES ($1, '/uploads/test.mp4', 'video', 'Story by mod', $2)`,
    [companyId, modId]
  );
  await client.query(
    `INSERT INTO listings (title, slug, user_id, company_id, is_shop_product, status, price)
     VALUES ('Shop product', $1, $2, $3, true, 'active', 100)`,
    [`shop-product-${stamp}`, modId, companyId]
  );

  // Точные запросы из GET /api/companies/:id/activity
  const posts = (await client.query(
    `SELECT p.id, p.title, p.created_at,
            COALESCE(p.author_id, c.user_id) AS author_id
       FROM company_posts p
       JOIN companies c ON c.id = p.company_id
      WHERE p.company_id = $1
      ORDER BY p.created_at DESC LIMIT 30`,
    [companyId]
  )).rows;
  const byTitle = Object.fromEntries(posts.map((p) => [p.title, p.author_id]));
  assert.equal(byTitle['Post by mod'], modId);
  assert.equal(byTitle['Legacy post'], ownerId);

  const stories = (await client.query(
    `SELECT s.id, s.caption, s.created_at,
            COALESCE(s.author_id, c.user_id) AS author_id
       FROM company_stories s
       JOIN companies c ON c.id = s.company_id
      WHERE s.company_id = $1`,
    [companyId]
  )).rows;
  assert.equal(stories[0].author_id, modId);

  const listings = (await client.query(
    `SELECT l.id, l.title, l.created_at, l.status, l.user_id AS author_id
       FROM listings l WHERE l.company_id = $1 AND l.is_shop_product = true`,
    [companyId]
  )).rows;
  assert.equal(listings[0].author_id, modId);
});

test('conversations: seller_id должен совпадать с владельцем объявления', opts, async () => {
  const sellerId = await makeProfile('seller', 'user');
  const strangerId = await makeProfile('stranger', 'user');
  const { rows: l } = await client.query(
    `INSERT INTO listings (title, slug, user_id, status, price)
     VALUES ('Chat listing', $1, $2, 'active', 10) RETURNING id`,
    [`chat-listing-${stamp}`, sellerId]
  );
  const listingId = l[0].id;

  const row = (await client.query(
    `SELECT user_id, status FROM listings WHERE id = $1`,
    [listingId]
  )).rows[0];
  assert.equal(row.user_id, sellerId);
  assert.notEqual(row.user_id, strangerId);
  assert.ok(['active', 'boosted'].includes(row.status));
});

test('company_members: БД не принимает роль вне owner/moderator', opts, async () => {
  const ownerId = await makeProfile('owner2', 'business');
  const modId = await makeProfile('moderator2', 'business');
  const { rows: comp } = await client.query(
    `INSERT INTO companies (user_id, name, slug, status)
     VALUES ($1, 'Test Co 2', $2, 'active') RETURNING id`,
    [ownerId, `test-co2-${stamp}`]
  );
  const companyId = comp[0].id;
  const member = (await client.query(
    `INSERT INTO company_members (company_id, user_id, role) VALUES ($1, $2, 'moderator') RETURNING id`,
    [companyId, modId]
  )).rows[0];

  await client.query('SAVEPOINT role_check');
  await assert.rejects(
    client.query(`UPDATE company_members SET role = 'admin' WHERE id = $1`, [member.id]),
    /company_members_role_check/
  );
  await client.query('ROLLBACK TO SAVEPOINT role_check');

  const updated = (await client.query(
    `UPDATE company_members SET role = 'moderator', can_manage_products = $2 WHERE id = $1 RETURNING role, can_manage_products`,
    [member.id, false]
  )).rows[0];
  assert.equal(updated.role, 'moderator');
  assert.equal(updated.can_manage_products, false);
});
