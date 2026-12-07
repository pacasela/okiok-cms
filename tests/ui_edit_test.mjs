// Browser-level test of listing edit flow: does the form restore characteristics?
import puppeteer from 'puppeteer';
import pool from '../server/db.js';

const BASE = 'http://localhost:3099';
const CAT_ID = process.argv[2];
let pass = 0, fail = 0;
const out = [];
function ok(n, c, e = '') { if (c) { pass++; out.push('PASS  ' + n); } else { fail++; out.push('FAIL  ' + n + (e ? ' :: ' + e : '')); } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const rnd = Date.now().toString(36).slice(-6);
const email = `ui-${rnd}@example.com`;
const password = 'password123';

const reg = await fetch(`${BASE}/api/auth/register`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email, password, name: 'UI Tester' }),
});
const regJson = await reg.json();
const token = regJson.token;
const userId = regJson.user.id;

const DESCR = 'Описание объявления для проверки формы редактирования в браузере';
const NEW_DESCR = 'Обновлённое описание после редактирования в браузере';

// Create a listing with filters through the API.
const created = await fetch(`${BASE}/api/listings`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  body: JSON.stringify({
    title: `UI listing ${rnd}`,
    description: DESCR,
    price: 1234,
    category_id: CAT_ID,
    city: 'Москва',
    district: 'Тверской',
    images: ['/uploads/placeholder.jpg'],
    status: 'pending',
    phone: '+7 900 123-45-67',
    filters: { rooms: 3, material: 'brick', extras: ['a', 'b'], has_lift: 'true' },
  }),
});
const cj = await created.json();
const listingId = cj.listing?.id;
ok('API: listing created for UI test', !!listingId, JSON.stringify(cj).slice(0, 200));

const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

// Log in through the API and copy the httpOnly cookie into the browser context.
const loginRes = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email, password }),
});
ok('UI: login succeeds', loginRes.status === 200, String(loginRes.status));
for (const c of loginRes.headers.getSetCookie?.() ?? []) {
  const [pair] = c.split(';');
  const eq = pair.indexOf('=');
  await page.setCookie({ name: pair.slice(0, eq), value: pair.slice(eq + 1), domain: 'localhost', path: '/' });
}

const readForm = () => page.evaluate(() => {
  const labels = [...document.querySelectorAll('label')];
  const priceLabel = labels.find((l) => /Стоимость/.test(l.textContent || ''));
  const price = priceLabel?.parentElement?.querySelector('input[type=number]');
  const title = [...document.querySelectorAll('input')].find((i) => i.value?.startsWith('UI listing'));
  const desc = document.querySelector('textarea');
  const chips = [...document.querySelectorAll('button')]
    .filter((b) => /border-gold-400/.test(b.className))
    .map((b) => b.textContent?.trim());
  const numbers = [...document.querySelectorAll('input[type=number]')].map((i) => i.value);
  const spans = [...document.querySelectorAll('span')].map((s) => s.textContent?.trim());
  const checked = [...document.querySelectorAll('input[type=checkbox]')].some((c) => c.checked);
  const imgs = document.querySelectorAll('img[src*="/uploads/"]').length;
  return { title: title?.value ?? null, price: price?.value ?? null, desc: desc?.value ?? null, chips, numbers, spans, checked, imgs };
});

await page.goto(`${BASE}/#/edit/${listingId}`, { waitUntil: 'networkidle2' });
await sleep(2500);
let form = await readForm();
ok('form: title restored', form.title === `UI listing ${rnd}`, String(form.title));
ok('form: price restored', Number(form.price) === 1234, String(form.price));
ok('form: description restored', form.desc === DESCR, String(form.desc).slice(0, 40));
ok('form: existing photo rendered', form.imgs >= 1, String(form.imgs));
ok('form: category filter block rendered', form.numbers.length >= 4, JSON.stringify(form.numbers));
ok('form: number filter value restored (3)', form.numbers.includes('3'), JSON.stringify(form.numbers));
ok('form: select chip restored (Кирпич)', form.chips.includes('Кирпич'), JSON.stringify(form.chips));
ok('form: multiselect chips restored (A, B)', form.chips.includes('A') && form.chips.includes('B'), JSON.stringify(form.chips));
ok('form: checkbox restored (Лифт)', form.checked === true, String(form.checked));

// Edit price + description and submit.
const edited = await page.evaluate((newDesc) => {
  const labels = [...document.querySelectorAll('label')];
  const priceLabel = labels.find((l) => /Стоимость/.test(l.textContent || ''));
  const price = priceLabel?.parentElement?.querySelector('input[type=number]');
  if (price) {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(price, '4321');
    price.dispatchEvent(new Event('input', { bubbles: true }));
  }
  const desc = document.querySelector('textarea');
  if (desc) {
    const dsetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    dsetter.call(desc, newDesc);
    desc.dispatchEvent(new Event('input', { bubbles: true }));
  }
  return { priceFound: !!price, descFound: !!desc };
}, NEW_DESCR);
ok('form: price and description fields found', edited.priceFound && edited.descFound, JSON.stringify(edited));
await sleep(300);
const clicked = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => /Сохранить изменения/.test(b.textContent || ''));
  if (!btn) return false;
  btn.click();
  return true;
});
ok('form: save button found', clicked);
await sleep(3500);
ok('submit navigates to product page', /#\/product\//.test(page.url()), page.url());

// Re-open edit: everything must still be there.
await page.goto(`${BASE}/#/edit/${listingId}`, { waitUntil: 'networkidle2' });
await sleep(2500);
form = await readForm();
ok('reload: new price persisted', Number(form.price) === 4321, String(form.price));
ok('reload: new description persisted', form.desc === NEW_DESCR, String(form.desc).slice(0, 40));
ok('reload: filters still restored', form.numbers.includes('3') && form.chips.includes('Кирпич'), JSON.stringify({ n: form.numbers, c: form.chips }).slice(0, 200));
ok('no uncaught page errors', errors.filter((e) => !/favicon|manifest|sw\.js|401/.test(e)).length === 0, JSON.stringify(errors.slice(0, 3)));

// Server-side verification independent of the UI.
const api = await fetch(`${BASE}/api/listings/by-id/${listingId}`, { headers: { Authorization: `Bearer ${token}` } });
const aj = await api.json();
ok('server: price saved', Number(aj.price) === 4321, String(aj.price));
ok('server: description saved', aj.description === NEW_DESCR, String(aj.description).slice(0, 40));
ok('server: filters kept after edit', (aj.filters || []).length >= 4, JSON.stringify((aj.filters || []).map((f) => f.key)));
ok('server: checkbox filter kept after edit', (aj.filters || []).some((f) => f.key === 'has_lift'), JSON.stringify((aj.filters || []).map((f) => `${f.key}=${f.value}`)));

await browser.close();
await pool.query('DELETE FROM listings WHERE id=$1', [listingId]);
await pool.query('DELETE FROM profiles WHERE id=$1', [userId]);
await pool.end();

console.log(out.join('\n'));
console.log(`\nPASS=${pass} FAIL=${fail}`);
process.exit(fail ? 1 : 0);
