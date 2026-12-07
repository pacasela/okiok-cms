// Focused test: category filter values round-trip on create + edit.
const BASE = process.env.BASE || 'http://localhost:3099';
const CAT_ID = process.argv[2];
if (!CAT_ID) { console.error('usage: node filter_roundtrip.mjs <categoryId>'); process.exit(1); }
let pass = 0, fail = 0;
const out = [];
function ok(n, c, e = '') { if (c) { pass++; out.push('PASS  ' + n); } else { fail++; out.push('FAIL  ' + n + (e ? ' :: ' + e : '')); } }
async function req(method, path, body, token) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}
const rnd = Math.random().toString(36).slice(2, 8);
const reg = await req('POST', '/api/auth/register', { email: `fr-${rnd}@example.com`, password: 'password123', name: 'FR' });
const tok = reg.data.token;
const create = await req('POST', '/api/listings', {
  title: `Filter roundtrip ${rnd}`,
  description: 'Описание для проверки характеристик объявления',
  price: 100, category_id: CAT_ID, city: 'Москва', images: ['/uploads/x.jpg'],
  status: 'pending',
  filters: { rooms: 3, material: 'brick', extras: ['a', 'b'], has_lift: 'true', area: 55 },
}, tok);
ok('create with filters', create.status === 201, JSON.stringify(create.data).slice(0, 300));
const id = create.data.listing?.id;
const got = await req('GET', `/api/listings/by-id/${id}`, undefined, tok);
const keys = [...new Set((got.data.filters || []).map((f) => f.key))].sort().join(',');
ok('by-id returns all 5 filter values', keys === 'area,extras,has_lift,material,rooms', keys);
const extras = (got.data.filters || []).filter((f) => f.key === 'extras').map((f) => f.value).sort().join(',');
ok('multiselect stores both values', extras === 'a,b', extras);
const material = (got.data.filters || []).find((f) => f.key === 'material');
ok('select value label resolved', material?.value === 'brick' && material?.value_label === 'Кирпич', JSON.stringify(material));
const slugRes = await req('GET', `/api/listings/${create.data.listing?.slug}`, undefined, tok);
ok('by-slug also returns filters', (slugRes.data.listing?.filters || []).length === 6, String((slugRes.data.listing?.filters || []).length));

// edit: keep everything, change rooms + price
const upd = await req('PATCH', `/api/listings/${id}`, {
  price: 777,
  filters: { rooms: 4, material: 'wood', extras: ['b'], has_lift: 'true', area: 60 },
}, tok);
ok('patch with filters', upd.status === 200, JSON.stringify(upd.data).slice(0, 200));
const got2 = await req('GET', `/api/listings/by-id/${id}`, undefined, tok);
const rooms = (got2.data.filters || []).find((f) => f.key === 'rooms');
ok('rooms updated to 4', Number(rooms?.value) === 4, JSON.stringify(rooms));
ok('price updated', Number(got2.data.price) === 777, got2.data.price);
const extras2 = (got2.data.filters || []).filter((f) => f.key === 'extras').map((f) => f.value).join(',');
ok('multiselect shrunk to [b]', extras2 === 'b', extras2);
ok('other fields preserved (title)', got2.data.title?.startsWith('Filter roundtrip'), got2.data.title);
ok('images preserved', Array.isArray(got2.data.images) && got2.data.images.length === 1);
ok('city preserved', got2.data.city === 'Москва');

// clearing filters removes them
const clr = await req('PATCH', `/api/listings/${id}`, { filters: {} }, tok);
ok('clear filters', clr.status === 200, String(clr.status));
const got3 = await req('GET', `/api/listings/by-id/${id}`, undefined, tok);
ok('filters actually cleared', (got3.data.filters || []).length === 0, JSON.stringify(got3.data.filters));

// invalid condition -> 400 not 500
const bad = await req('PATCH', `/api/listings/${id}`, { condition: 'broken' }, tok);
ok('invalid condition returns 400', bad.status === 400, String(bad.status));
// non-uuid id -> 404 not 500
const nonuuid = await req('PATCH', `/api/listings/not-a-uuid`, { price: 1 }, tok);
ok('non-uuid id returns 404', nonuuid.status === 404, String(nonuuid.status));

await req('DELETE', `/api/listings/${id}`, undefined, tok);
console.log(out.join('\n'));
console.log(`\nPASS=${pass} FAIL=${fail}`);
process.exit(fail ? 1 : 0);
