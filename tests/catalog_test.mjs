// Catalog: filters, sorting, pagination, exclusion of unpublished/shop products.
import pool from '../server/db.js';

const BASE = 'http://localhost:3099';
let pass = 0, fail = 0;
const out = [];
function ok(n, c, e = '') { if (c) { pass++; out.push('PASS  ' + n); } else { fail++; out.push('FAIL  ' + n + (e ? ' :: ' + e : '')); } }
async function get(p, t) {
  const r = await fetch(BASE + p, { headers: t ? { Authorization: 'Bearer ' + t } : {} });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}

const rnd = Date.now().toString(36).slice(-6);
// Parent category with a child, and a grandchild under the child.
const parent = (await pool.query(
  `INSERT INTO categories (name, slug) VALUES ($1,$2) RETURNING id`, [`CatP ${rnd}`, `catp-${rnd}`]
)).rows[0];
const child = (await pool.query(
  `INSERT INTO categories (name, slug, parent_id) VALUES ($1,$2,$3) RETURNING id`, [`CatC ${rnd}`, `catc-${rnd}`, parent.id]
)).rows[0];
const grand = (await pool.query(
  `INSERT INTO categories (name, slug, parent_id) VALUES ($1,$2,$3) RETURNING id`, [`CatG ${rnd}`, `catg-${rnd}`, child.id]
)).rows[0];
const { rows: [user] } = await pool.query(
  `INSERT INTO profiles (email, password_hash, name) VALUES ($1,'x','Cat') RETURNING id`, [`cat-${rnd}@example.com`]
);
const mk = async (title, price, catId, status, extra = {}) => {
  const { rows: [l] } = await pool.query(
    `INSERT INTO listings (title, slug, description, price, category_id, city, user_id, status, is_shop_product)
     VALUES ($1,$2,$3,$4,$5,'Москва',$6,$7,$8) RETURNING id`,
    [title, `slug-${title.replace(/\s+/g, '-')}-${rnd}`, extra.description ?? 'описание', price, catId, user.id, status, extra.shop === true]
  );
  return l.id;
};
const a = await mk(`Alpha ${rnd}`, 100, grand.id, 'active');
const b = await mk(`Beta ${rnd}`, 500, child.id, 'active');
const c = await mk(`Gamma ${rnd}`, 900, parent.id, 'pending');
const d = await mk(`Delta ${rnd}`, 50, grand.id, 'blocked');
const e = await mk(`Epsilon ${rnd}`, 300, grand.id, 'active', { shop: true });
const f = await mk(`Zeta ${rnd}`, 700, grand.id, 'active', { description: 'уникальное словораспознавание' });

const ids = (r) => new Set((r.data.listings || []).map((l) => l.id));

const byParent = await get(`/api/listings?categorySlug=catp-${rnd}&limit=50`);
const ip = ids(byParent);
ok('category parent finds grandchild listing', ip.has(a), JSON.stringify([...ip]).slice(0, 120));
ok('category parent finds child listing', ip.has(b));
ok('pending listing excluded', !ip.has(c));
ok('blocked listing excluded', !ip.has(d));
ok('shop product excluded from catalog', !ip.has(e));
ok('published listing included', ip.has(f));

const byGrand = await get(`/api/listings?categorySlug=catg-${rnd}&limit=50`);
ok('grandchild category returns its own listings', ids(byGrand).has(a) && !ids(byGrand).has(b));

const byId = await get(`/api/listings?category=${parent.id}&limit=50`);
ok('category by id also matches subtree', ids(byId).has(a), String(byId.status));

const priceRange = await get(`/api/listings?categorySlug=catg-${rnd}&priceMin=400&priceMax=800&limit=50`);
ok('price range filter', ids(priceRange).has(f) && !ids(priceRange).has(a), JSON.stringify([...ids(priceRange)]));

const searchDesc = await get(`/api/listings?search=словораспознавание&limit=50`);
ok('search matches description', ids(searchDesc).has(f), String(searchDesc.status));
const searchTitle = await get(`/api/listings?search=Epsilon&limit=50`);
ok('search by title does not return shop-only product', !ids(searchTitle).has(e), JSON.stringify([...ids(searchTitle)]));

const asc = await get(`/api/listings?categorySlug=catg-${rnd}&sort=price_asc&limit=50`);
const ascPrices = (asc.data.listings || []).map((l) => Number(l.price));
ok('sort price_asc ordered', ascPrices.every((v, i) => i === 0 || ascPrices[i - 1] <= v), JSON.stringify(ascPrices));
const desc = await get(`/api/listings?categorySlug=catg-${rnd}&sort=price_desc&limit=50`);
const descPrices = (desc.data.listings || []).map((l) => Number(l.price));
ok('sort price_desc ordered', descPrices.every((v, i) => i === 0 || descPrices[i - 1] >= v), JSON.stringify(descPrices));

// pagination stability
const p1 = await get(`/api/listings?categorySlug=catg-${rnd}&limit=1&page=1`);
const p2 = await get(`/api/listings?categorySlug=catg-${rnd}&limit=1&page=2`);
const s1 = ids(p1), s2 = ids(p2);
ok('pagination returns distinct pages', s1.size === 1 && s2.size === 1 && [...s1][0] !== [...s2][0], `${[...s1]} vs ${[...s2]}`);
ok('pagination reports total', Number(p1.data.total) >= 2, String(p1.data.total));

// garbage query values must not 500
for (const q of ['priceMin=abc', 'page=0', 'limit=9999', 'condition=bogus', 'categorySlug=nope']) {
  const r = await get(`/api/listings?${q}`);
  ok(`catalog tolerates ${q}`, r.status === 200, String(r.status));
}

// response keeps DB fields
const one = await get(`/api/listings?categorySlug=catg-${rnd}&limit=1`);
const item = (one.data.listings || [])[0] || {};
ok('response keeps is_shop_product field', 'is_shop_product' in item, Object.keys(item).join(','));
ok('response keeps status/is_featured fields', 'status' in item && 'is_featured' in item);

await pool.query(`DELETE FROM listings WHERE user_id=$1`, [user.id]);
await pool.query(`DELETE FROM profiles WHERE id=$1`, [user.id]);
await pool.query(`DELETE FROM categories WHERE id IN ($1,$2,$3)`, [grand.id, child.id, parent.id]);

console.log(out.join('\n'));
console.log(`\nPASS=${pass} FAIL=${fail}`);
await pool.end();
process.exit(fail ? 1 : 0);
