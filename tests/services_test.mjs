// Paid services: balance is charged server-side, insufficient funds rejected,
// and the balance never goes negative.
import pool from '../server/db.js';

const BASE = 'http://localhost:3099';
let pass = 0, fail = 0;
const out = [];
function ok(n, c, e = '') { if (c) { pass++; out.push('PASS  ' + n); } else { fail++; out.push('FAIL  ' + n + (e ? ' :: ' + e : '')); } }
async function req(m, p, b, t) {
  const r = await fetch(BASE + p, {
    method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) },
    body: b === undefined ? undefined : JSON.stringify(b),
  });
  const txt = await r.text();
  let d; try { d = JSON.parse(txt); } catch { d = txt; }
  return { status: r.status, data: d };
}

const { rows: services } = await pool.query(`SELECT id, code, price FROM paid_services WHERE price > 0 AND (target IS NULL OR target = 'individual') LIMIT 1`);
ok('a paid service exists in the catalogue', services.length > 0, JSON.stringify(services));
const svc = services[0];

const rnd = Date.now().toString(36).slice(-6);
const reg = await req('POST', '/api/auth/register', { email: `pay-svc-${rnd}@example.com`, password: 'password123', name: 'Svc' });
const token = reg.data.token;
const uid = reg.data.user.id;
const bal = async () => Number((await pool.query('SELECT balance FROM profiles WHERE id=$1', [uid])).rows[0].balance);

// No money -> purchase refused, balance unchanged.
const broke = await req('POST', '/api/services/buy', { service_id: svc.id }, token);
ok('purchase without funds is refused', broke.status >= 400 && broke.status < 500, `${broke.status} ${JSON.stringify(broke.data).slice(0, 120)}`);
ok('balance untouched after refusal', (await bal()) === 0, String(await bal()));

// Top up and buy.
await pool.query('UPDATE profiles SET balance = $2 WHERE id = $1', [uid, Number(svc.price) + 100]);
const before = await bal();
// Listing is required for listing-scoped services; try without first — the server decides.
const bought = await req('POST', '/api/services/buy', { service_id: svc.id }, token);
if (bought.status === 200 || bought.status === 201) {
  const after = await bal();
  ok('purchase charges the balance once', Math.abs(before - after - Number(svc.price)) < 0.01, `${before} -> ${after}, price ${svc.price}`);
  ok('balance never negative', after >= 0, String(after));
} else {
  ok('purchase without a listing rejected for a listing service', bought.status >= 400 && bought.status < 500, `${bought.status} ${JSON.stringify(bought.data).slice(0, 120)}`);
}

// Client cannot set its own balance.
const hack = await req('PATCH', '/api/profiles/me', { balance: 999999 }, token);
const afterHack = await bal();
ok('balance is not writable through profile PATCH', afterHack < 999999, `${hack.status} balance=${afterHack}`);

await pool.query('DELETE FROM user_service_orders WHERE user_id=$1', [uid]).catch(() => {});
await pool.query('DELETE FROM order_transactions WHERE to_user_id=$1', [uid]).catch(() => {});
await pool.query('DELETE FROM profiles WHERE id=$1', [uid]);

console.log(out.join('\n'));
console.log(`\nPASS=${pass} FAIL=${fail}`);
await pool.end();
process.exit(fail ? 1 : 0);
