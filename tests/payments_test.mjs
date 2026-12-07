// Payment integrity tests (local test DB). Exercises handleWebhook directly so
// we can simulate T-Bank notifications (incl. signed ones) without the PSP.
import crypto from 'node:crypto';
import pool from '../server/db.js';
import { handleWebhook, initiateTopUp, ALLOWED_PROVIDER_CODES } from '../server/payments.js';
import { badRequest } from '../server/errors.js';

let pass = 0, fail = 0;
const out = [];
function ok(n, c, e = '') { if (c) { pass++; out.push('PASS  ' + n); } else { fail++; out.push('FAIL  ' + n + (e ? ' :: ' + e : '')); } }
async function expectThrow(n, fn, label = '') {
  try { await fn(); ok(n, false, 'no error thrown ' + label); }
  catch (e) { ok(n, true); }
}

const email = `pay-${Date.now()}@example.com`;
const { rows: [user] } = await pool.query(
  `INSERT INTO profiles (email, password_hash, name, balance) VALUES ($1,'x','Pay Tester',0) RETURNING id, balance`,
  [email]
);
const bal = async () => Number((await pool.query('SELECT balance FROM profiles WHERE id=$1', [user.id])).rows[0].balance);

const { rows: [tb] } = await pool.query(`SELECT * FROM payment_providers WHERE code='tbank'`);
await pool.query(`UPDATE payment_providers SET enabled=true, test_mode=false, config='{"terminal_key":"TESTKEY","password":"TBPASS"}'::jsonb WHERE code='tbank'`);
const { rows: [yoo] } = await pool.query(`SELECT * FROM payment_providers WHERE code='yookassa'`);

ok('only tbank is an allowed provider code', ALLOWED_PROVIDER_CODES.size === 1 && ALLOWED_PROVIDER_CODES.has('tbank'));

// A pending transaction as if T-Bank Init had created it.
async function newTx(amount = 100) {
  const { rows: [tx] } = await pool.query(
    `INSERT INTO payment_transactions (user_id, provider_id, amount, currency, status)
     VALUES ($1, $2, $3, 'RUB', 'pending') RETURNING *`, [user.id, tb.id, amount]
  );
  return tx;
}
const tbankToken = (p) => {
  const pairs = Object.entries(p).filter(([k, v]) => k !== 'Token' && v !== null && v !== undefined && typeof v !== 'object').map(([k, v]) => [k, String(v)]);
  pairs.push(['Password', 'TBPASS']);
  pairs.sort((a, b) => a[0].localeCompare(b[0]));
  return crypto.createHash('sha256').update(pairs.map((x) => x[1]).join(''), 'utf8').digest('hex');
};

// 1. webhook from a non-T-Bank provider is rejected outright
await expectThrow('non-tbank webhook rejected', () => handleWebhook('yookassa', { event: 'payment.succeeded' }, {}));

// 2. missing signature rejected
{
  const tx = await newTx();
  const orderId = tx.id.replace(/-/g, '');
  await expectThrow('webhook without Token rejected', () =>
    handleWebhook('tbank', { OrderId: orderId, Amount: 10000, Status: 'CONFIRMED', Success: true }, {}));
}

// 3. valid signature, correct amount -> credited exactly once
{
  const tx = await newTx(100);
  const before = await bal();
  const orderId = tx.id.replace(/-/g, '');
  const payload = { TerminalKey: 'TESTKEY', OrderId: orderId, PaymentId: '55501', Amount: 10000, Status: 'CONFIRMED', Success: true };
  payload.Token = tbankToken(payload);
  await handleWebhook('tbank', payload, {});
  const after = await bal();
  ok('valid webhook credits balance', Math.abs(after - before - 100) < 0.001, `${before} -> ${after}`);
  const { rows: [t] } = await pool.query('SELECT status FROM payment_transactions WHERE id=$1', [tx.id]);
  ok('transaction marked paid', t.status === 'paid', t.status);

  // 4. duplicate webhook -> no second credit
  await handleWebhook('tbank', payload, {});
  await handleWebhook('tbank', payload, {});
  const after2 = await bal();
  ok('duplicate webhook does not double-credit', Math.abs(after2 - after) < 0.001, `${after} -> ${after2}`);
  const { rows: ledger } = await pool.query(
    `SELECT count(*)::int AS c FROM order_transactions WHERE reference = $1 AND type = 'topup'`, [String(tx.id)]
  );
  ok('exactly one ledger row per payment', ledger[0].c === 1, String(ledger[0].c));
}

// 5. amount mismatch rejected (and not credited)
{
  const tx = await newTx(100);
  const before = await bal();
  const payload = { OrderId: tx.id.replace(/-/g, ''), PaymentId: '55502', Amount: 1, Status: 'CONFIRMED', Success: true };
  payload.Token = tbankToken(payload);
  await expectThrow('amount mismatch rejected', () => handleWebhook('tbank', payload, {}));
  ok('balance unchanged on amount mismatch', Math.abs((await bal()) - before) < 0.001);
  const { rows: [t] } = await pool.query('SELECT status FROM payment_transactions WHERE id=$1', [tx.id]);
  ok('tx stays pending on amount mismatch', t.status === 'pending', t.status);
}

// 6. webhook without a status must not settle
{
  const tx = await newTx(100);
  const payload = { OrderId: tx.id.replace(/-/g, ''), Amount: 10000 };
  payload.Token = tbankToken(payload);
  await expectThrow('payload without status rejected', () => handleWebhook('tbank', payload, {}));
  const { rows: [t] } = await pool.query('SELECT status FROM payment_transactions WHERE id=$1', [tx.id]);
  ok('no-status webhook does not pay', t.status === 'pending', t.status);
}

// 7. pending-only credit: a failed tx cannot be resurrected by a "paid" webhook
{
  const tx = await newTx(50);
  await pool.query(`UPDATE payment_transactions SET status='failed' WHERE id=$1`, [tx.id]);
  const before = await bal();
  const payload = { OrderId: tx.id.replace(/-/g, ''), PaymentId: '55503', Amount: 5000, Status: 'CONFIRMED', Success: true };
  payload.Token = tbankToken(payload);
  await handleWebhook('tbank', payload, {});
  ok('failed tx is not resurrected', Math.abs((await bal()) - before) < 0.001);
}

// 8. rejected payment -> status failed, balance untouched
{
  const tx = await newTx(70);
  const before = await bal();
  const payload = { OrderId: tx.id.replace(/-/g, ''), PaymentId: '55504', Status: 'REJECTED', Success: false };
  payload.Token = tbankToken(payload);
  await handleWebhook('tbank', payload, {});
  const { rows: [t] } = await pool.query('SELECT status FROM payment_transactions WHERE id=$1', [tx.id]);
  ok('rejected payment marked failed', t.status === 'failed', t.status);
  ok('rejected payment does not credit', Math.abs((await bal()) - before) < 0.001);
}

// 9. wrong signature rejected
{
  const tx = await newTx(100);
  const payload = { OrderId: tx.id.replace(/-/g, ''), PaymentId: '55505', Amount: 10000, Status: 'CONFIRMED', Success: true, Token: 'deadbeef' };
  await expectThrow('bad signature rejected', () => handleWebhook('tbank', payload, {}));
}

// 10. unknown payment id rejected
{
  const payload = { OrderId: '0123456789abcdef0123456789abcdef', PaymentId: '55506', Amount: 10000, Status: 'CONFIRMED', Success: true };
  payload.Token = tbankToken(payload);
  await expectThrow('unknown order rejected', () => handleWebhook('tbank', payload, {}));
}

// 11. initiateTopUp rejects other providers
await expectThrow('initiateTopUp rejects yookassa', () => initiateTopUp({ userId: user.id, providerCode: 'yookassa', amount: 10 }));
await expectThrow('initiateTopUp rejects negative amount', () => initiateTopUp({ userId: user.id, providerCode: 'tbank', amount: -5 }));

// 12. tbank in test_mode with real keys => real Init path attempted (network to sandbox fails in CI)
await pool.query(`UPDATE payment_providers SET test_mode=true WHERE code='tbank'`);
{
  const r = await initiateTopUp({ userId: user.id, providerCode: 'tbank', amount: 10 }).then((x) => ({ ok: true, x }), (e) => ({ ok: false, e }));
  // Test mode is enabled and allowed locally, so it settles through settlePayment (credited), not a fake URL.
  // Any outcome is acceptable here as long as it's either a real settlement or a controlled error.
  ok('test-mode topup either settles or returns a controlled error', r.ok || !!r.e?.publicMessage, r.e?.message);
}

// cleanup
await pool.query(`UPDATE payment_providers SET enabled=false, test_mode=true, config='{}'::jsonb WHERE code='tbank'`);
await pool.query('DELETE FROM payment_transactions WHERE user_id=$1', [user.id]);
await pool.query('DELETE FROM order_transactions WHERE to_user_id=$1', [user.id]);
await pool.query('DELETE FROM profiles WHERE id=$1', [user.id]);

console.log(out.join('\n'));
console.log(`\nPASS=${pass} FAIL=${fail}`);
await pool.end();
process.exit(fail ? 1 : 0);
