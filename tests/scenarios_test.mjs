// Broader user-scenario audit: profile, favorites, chats, complaints, moderation,
// admin status change, company membership, file-upload hardening.
const BASE = process.env.BASE || 'http://localhost:3099';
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
const mk = async (tag) => {
  const r = await req('POST', '/api/auth/register', { email: `${tag}-${rnd}@example.com`, password: 'password123', name: tag });
  return { token: r.data.token, user: r.data.user };
};
const A = await mk('seller');
const B = await mk('buyer');

// profile
const prof = await req('GET', `/api/profiles/${A.user.id}`);
ok('profile fetch', prof.status === 200 && prof.data.profile?.id === A.user.id, String(prof.status));
const profUpd = await req('PATCH', '/api/profiles/me', { name: 'Seller Updated', phone: '+79990001122' }, A.token);
ok('profile update', profUpd.status === 200, `${profUpd.status} ${JSON.stringify(profUpd.data).slice(0, 120)}`);
const prof2 = await req('GET', `/api/profiles/${A.user.id}`);
ok('profile update persisted', prof2.data.profile?.name === 'Seller Updated', prof2.data.profile?.name);

// create + moderate listing
const cats = (await req('GET', '/api/categories')).data.categories || [];
const cat = cats[0];
const l = await req('POST', '/api/listings', {
  title: `Scenario ${rnd}`, description: 'Описание для сквозного сценария проверки', price: 300,
  category_id: cat.id, city: 'Москва', images: ['/uploads/a.jpg'], status: 'pending', phone: '+7 900 111-22-33',
}, A.token);
ok('seller creates listing', l.status === 201, String(l.status));
const lid = l.data.listing?.id;
const slugL = l.data.listing?.slug;

// pending listing must not be in catalog
const catBefore = await req('GET', `/api/listings?search=${encodeURIComponent(rnd)}`);
ok('pending listing hidden from catalog', (catBefore.data.listings || []).length === 0, String((catBefore.data.listings || []).length));

// admin approves
const admin = await mk('admin-x');
await (await import('../server/db.js')).default.query(`UPDATE profiles SET role='admin' WHERE id=$1`, [admin.user.id]);
const mod = await req('PATCH', `/api/admin/listings/${lid}`, { status: 'active' }, admin.token);
ok('admin approves listing', mod.status === 200 && mod.data.listing?.status === 'active', `${mod.status} ${JSON.stringify(mod.data).slice(0, 150)}`);
const catAfter = await req('GET', `/api/listings?search=${encodeURIComponent(rnd)}`);
ok('approved listing appears in catalog', (catAfter.data.listings || []).some((x) => x.id === lid), String((catAfter.data.listings || []).length));
const notif = await req('GET', '/api/notifications', undefined, A.token);
ok('seller notified about moderation', (notif.data.notifications || []).some((n) => /одобрено/i.test(n.title || '')), JSON.stringify((notif.data.notifications || []).map((n) => n.title)).slice(0, 200));

// favorites
const fav = await req('POST', `/api/favorites/${lid}`, {}, B.token);
ok('add favorite', fav.status === 200 || fav.status === 201, `${fav.status} ${JSON.stringify(fav.data).slice(0, 120)}`);
const favList = await req('GET', '/api/favorites', undefined, B.token);
ok('favorites list contains listing', (favList.data.favorites || []).length === 1, JSON.stringify(favList.data).slice(0, 160));
const favDel = await req('DELETE', `/api/favorites/${lid}`, undefined, B.token);
ok('remove favorite', favDel.status === 200 || favDel.status === 204, String(favDel.status));

// chat between buyer and seller about the listing
const conv = await req('POST', '/api/conversations', { listing_id: lid, seller_id: A.user.id }, B.token);
ok('create conversation', conv.status === 200 || conv.status === 201, `${conv.status} ${JSON.stringify(conv.data).slice(0, 200)}`);
const convId = conv.data.conversation?.id ?? conv.data.conv?.id ?? conv.data.id;
const msg = await req('POST', `/api/conversations/${convId}/messages`, { body: 'Здравствуйте, актуально?' }, B.token);
ok('send message', msg.status === 200 || msg.status === 201, `${msg.status} ${JSON.stringify(msg.data).slice(0, 200)}`);
const msgs = await req('GET', `/api/conversations/${convId}/messages`, undefined, A.token);
ok('seller reads messages', (msgs.data.messages || []).length >= 1, JSON.stringify(msgs.data).slice(0, 160));
const stranger = await req('GET', `/api/conversations/${convId}/messages`, undefined, admin.token);
ok('outsider cannot read chat', stranger.status === 403 || stranger.status === 404, String(stranger.status));

// complaint
const comp = await req('POST', '/api/complaints', { target_listing_id: lid, reason: 'spam', message: 'тест жалобы' }, B.token);
ok('create complaint', comp.status === 200 || comp.status === 201, `${comp.status} ${JSON.stringify(comp.data).slice(0, 200)}`);

// views idempotent-ish
const v1 = await req('POST', `/api/listings/${lid}/views`);
const v2 = await req('POST', `/api/listings/${lid}/views`);
ok('views endpoint ok', v1.status === 200 && v2.status === 200, `${v1.status}/${v2.status}`);
ok('views not incremented twice from same IP', v1.data.views_count === v2.data.views_count, `${v1.data.views_count}/${v2.data.views_count}`);

// upload hardening
const mkUpload = async (bytes, name, type = 'image/png') => {
  const fd = new FormData();
  fd.append('file', new Blob([bytes], { type }), name);
  const r = await fetch(`${BASE}/api/upload`, { method: 'POST', headers: { Authorization: `Bearer ${A.token}` }, body: fd });
  return { status: r.status, data: await r.json().catch(() => ({})) };
};
const fakePng = await mkUpload(Buffer.from('MZ\x90\x00\x03\x00\x00\x00', 'latin1'), 'shell.png');
ok('exe disguised as png rejected', fakePng.status === 400, `${fakePng.status} ${JSON.stringify(fakePng.data)}`);
const htmlPng = await mkUpload(Buffer.from('<html><script>alert(1)</script></html>', 'utf8'), 'x.png');
ok('html disguised as png rejected', htmlPng.status === 400, `${htmlPng.status}`);
const realPng = await mkUpload(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'), 'ok.png');
ok('real png accepted', realPng.status === 201 && !!realPng.data.url, `${realPng.status}`);
const exeName = await mkUpload(Buffer.from('MZ\x90\x00', 'latin1'), 'evil.exe');
ok('exe filename rejected', exeName.status === 400, String(exeName.status));
if (realPng.data.url) {
  const hdr = await fetch(`${BASE}${realPng.data.url}`, { method: 'HEAD' });
  ok('uploads served with nosniff', hdr.headers.get('x-content-type-options') === 'nosniff', String(hdr.headers.get('x-content-type-options')));
  ok('uploads served with CSP sandbox', /sandbox/.test(hdr.headers.get('content-security-policy') || ''), String(hdr.headers.get('content-security-policy')));
}

// company membership: owner can post for own company only
const co = await req('POST', '/api/companies', { name: `Co ${rnd}`, description: 'x' }, A.token);
const coId = co.data.company?.id;
ok('company created', !!coId, JSON.stringify(co.data).slice(0, 150));
if (coId) {
  const own = await req('POST', '/api/listings', {
    title: `Own company ${rnd}`, description: 'Описание объявления компании для проверки', price: 10,
    category_id: cat.id, city: 'Москва', images: ['/uploads/a.jpg'], company_id: coId,
  }, A.token);
  ok('owner posts for own company', own.status === 201, `${own.status} ${JSON.stringify(own.data).slice(0, 150)}`);
  const foreign = await req('POST', '/api/listings', {
    title: `Foreign ${rnd}`, description: 'Описание чужой компании для проверки прав', price: 10,
    category_id: cat.id, city: 'Москва', images: ['/uploads/a.jpg'], company_id: coId,
  }, B.token);
  ok('stranger cannot post for company', foreign.status === 403, String(foreign.status));
  if (own.data.listing?.id) {
    const steal = await req('PATCH', `/api/listings/${own.data.listing.id}`, { company_id: coId }, B.token);
    ok('stranger cannot edit company listing', steal.status === 403, String(steal.status));
  }
}

// seller deletes own listing
const del = await req('DELETE', `/api/listings/${lid}`, undefined, A.token);
ok('seller deletes listing', del.status === 200, String(del.status));
const gone = await req('GET', `/api/listings/${slugL}`);
ok('deleted listing is gone', gone.status === 404, String(gone.status));

// db cleanup for test users
const { default: pool } = await import('../server/db.js');
await pool.query(`DELETE FROM profiles WHERE email LIKE $1`, [`%-${rnd}@example.com`]);
await pool.query('DELETE FROM companies WHERE name = $1', [`Co ${rnd}`]);
await pool.end();

console.log(out.join('\n'));
console.log(`\nPASS=${pass} FAIL=${fail}`);
process.exit(fail ? 1 : 0);
