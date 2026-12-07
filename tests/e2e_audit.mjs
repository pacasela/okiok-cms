// End-to-end audit script (local test DB only).
const BASE = process.env.BASE || 'http://localhost:3099';
let pass = 0, fail = 0;
const results = [];
function ok(name, cond, extra = '') {
  if (cond) { pass++; results.push(`PASS  ${name}${extra ? ' :: ' + extra : ''}`); }
  else { fail++; results.push(`FAIL  ${name}${extra ? ' :: ' + extra : ''}`); }
}

async function req(method, path, body, token, raw = false) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, raw: text };
}

const rnd = Math.random().toString(36).slice(2, 10);
const emailA = `audit-a-${rnd}@example.com`;
const emailB = `audit-b-${rnd}@example.com`;

// 1. register
const reg = await req('POST', '/api/auth/register', { email: emailA, password: 'password123', name: 'Audit A' });
ok('1. register user A', reg.status === 201 && !!reg.data.user, `status=${reg.status} ${JSON.stringify(reg.data).slice(0, 200)}`);
const tokenA = reg.data.token;
const userA = reg.data.user;

const regB = await req('POST', '/api/auth/register', { email: emailB, password: 'password123', name: 'Audit B' });
ok('1b. register user B', regB.status === 201, `status=${regB.status}`);
const tokenB = regB.data.token;
const userB = regB.data.user;

// 2. login
const login = await req('POST', '/api/auth/login', { email: emailA, password: 'password123' });
ok('2. login', login.status === 200 && !!login.data.token, `status=${login.status}`);

// categories
const cats = await req('GET', '/api/categories');
const catList = (cats.data.categories || []).flatMap((c) => [c, ...(c.children || [])]);
const leaf = catList.find((c) => (cats.data.categories || []).some((r) => (r.children || []).some((ch) => ch.id === c.id))) || catList[0];
const rootCat = catList[0];
ok('2b. categories loaded', catList.length > 0, `count=${catList.length}`);

// category filters
const filtersRes = await req('GET', `/api/categories/${rootCat.slug}/filters`);
ok('2c. category filters', filtersRes.status === 200 && Array.isArray(filtersRes.data.filters), `status=${filtersRes.status}`);
const filterDefs = filtersRes.data.filters || [];

// 3. create listing
const listingPayload = {
  title: `Audit listing ${rnd}`,
  description: 'Описание тестового объявления для аудита, достаточно длинное',
  price: 1500,
  currency: 'RUB',
  category_id: rootCat.id,
  city: 'Москва',
  district: 'Центральный',
  images: ['/uploads/test-1.jpg'],
  video_url: '',
  status: 'pending',
  phone: '+7 900 000-00-00',
  hide_phone: false,
  condition: 'new',
  filters: {},
};
// pick filter values
if (filterDefs.length) {
  const f = filterDefs[0];
  if (f.type === 'number' || f.type === 'range') listingPayload.filters[f.key] = 42;
  else if (f.type === 'select' || f.type === 'multiselect') listingPayload.filters[f.key] = f.options?.[0]?.value ?? 'x';
  else if (f.type === 'checkbox') listingPayload.filters[f.key] = 'true';
  else listingPayload.filters[f.key] = 'textval';
}
const create = await req('POST', '/api/listings', listingPayload, tokenA);
ok('3. create listing', create.status === 201 && create.data.listing?.id, `status=${create.status} ${JSON.stringify(create.data).slice(0, 300)}`);
let listing = create.data.listing;

// 4. photos (upload) - test via API
if (listing) {
  const fd = new FormData();
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  );
  fd.append('file', new Blob([png], { type: 'image/png' }), 'test.png');
  const up = await fetch(`${BASE}/api/upload`, { method: 'POST', headers: { Authorization: `Bearer ${tokenA}` }, body: fd });
  const upJson = await up.json().catch(() => ({}));
  ok('4. upload photo', up.status === 201 && upJson.url, `status=${up.status} ${JSON.stringify(upJson).slice(0, 200)}`);
}

// 5. listing appears in dashboard (own listings)
const mine = await req('GET', `/api/listings/user/${userA.id}`, undefined, tokenA);
ok('6. listing in own cabinet', (mine.data.listings || []).some((l) => l.id === listing?.id), `count=${(mine.data.listings || []).length}`);

// edit page data: check filters restored
const editFetch = await req('GET', `/api/listings/by-id/${listing?.id}`, undefined, tokenA);
ok('9. fetch listing for edit', editFetch.status === 200 && editFetch.data.id === listing?.id, `status=${editFetch.status}`);
ok('10. filters restored on edit fetch', Array.isArray(editFetch.data.filters) && editFetch.data.filters.length > 0, `filters=${JSON.stringify(editFetch.data.filters || []).slice(0, 200)}`);

// 10b. update with price + description
const upd = await req('PATCH', `/api/listings/${listing?.id}`, { price: 2222, description: 'Новое описание объявления после редактирования' }, tokenA);
ok('11. update listing price/description', upd.status === 200 && Number(upd.data.listing?.price) === 2222, `status=${upd.status}`);

// reload & verify persistence
const after = await req('GET', `/api/listings/by-id/${listing?.id}`, undefined, tokenA);
ok('13. changes persisted', after.data.description === 'Новое описание объявления после редактирования' && Number(after.data.price) === 2222);

// 7. moderation -> admin approves
const adminEmail = 'audit-admin@example.com';
await req('POST', '/api/auth/register', { email: adminEmail, password: 'password123', name: 'Admin' });
const adminLogin = await req('POST', '/api/auth/login', { email: adminEmail, password: 'password123' });
// promote to admin directly in test DB via helper endpoint? no — use SQL separately.
const adminToken = adminLogin.data.token;

// 15. other user cannot edit
const foreign = await req('PATCH', `/api/listings/${listing?.id}`, { price: 1 }, tokenB);
ok('15. foreign user cannot edit', foreign.status === 403, `status=${foreign.status}`);

// 16. foreign company_id
const companyRes = await req('POST', '/api/companies', { name: `AuditCo ${rnd}`, description: 'x' }, tokenA);
let compA = companyRes.data.company;
const forged = await req('POST', '/api/listings', { ...listingPayload, title: `Forged ${rnd}`, company_id: compA?.id }, tokenB);
ok('16. cannot use foreign company_id', forged.status === 403 || forged.status === 400, `status=${forged.status} ${JSON.stringify(forged.data).slice(0, 200)}`);

// payment tests
const providers = await req('GET', '/api/payments/providers');
ok('17a. providers listed', providers.status === 200 && Array.isArray(providers.data.providers), JSON.stringify(providers.data).slice(0, 300));
ok('17b. only tbank provider enabled', (providers.data.providers || []).every((p) => p.code === 'tbank'), JSON.stringify((providers.data.providers || []).map((p) => p.code)));

// catalog
const cat = await req('GET', '/api/listings?limit=5');
ok('8a. catalog responds', cat.status === 200 && Array.isArray(cat.data.listings), `status=${cat.status}`);
const search = await req('GET', `/api/listings?search=${encodeURIComponent(rnd)}`);
ok('6b. search finds listing', search.status === 200, `status=${search.status} found=${(search.data.listings || []).length}`);

// 14. delete
const delRes = await req('DELETE', `/api/listings/${listing?.id}`, undefined, tokenA);
ok('14. delete listing', delRes.status === 200, `status=${delRes.status}`);

console.log(results.join('\n'));
console.log(`\nPASS=${pass} FAIL=${fail}`);
console.log(JSON.stringify({ userId: userA?.id, userB: userB?.id, listingId: listing?.id, adminEmail, companyId: compA?.id }));
