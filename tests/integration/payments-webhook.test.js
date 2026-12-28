import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startServer, stopServer, client, uniqueEmail, integrationOpts, withDb } from './harness.js';

after(() => stopServer());

// Тот же алгоритм, что в server/payments.js: SHA256(значения всех скалярных
// полей, отсортированных по ключу, + пароль терминала).
function tbankToken(params, password) {
  const pairs = Object.entries(params)
    .filter(([k, v]) => k !== 'Token' && k !== 'token' && v !== undefined && v !== null)
    .map(([k, v]) => [k, String(v)]);
  pairs.push(['Password', password]);
  pairs.sort((a, b) => a[0].localeCompare(b[0]));
  return crypto.createHash('sha256').update(pairs.map((p) => p[1]).join(''), 'utf8').digest('hex');
}

test('payments webhook: подпись обязательна, повторное уведомление не зачисляет дважды', integrationOpts, async () => {
  const base = await startServer();

  const c = client();
  const reg = await c.post('/auth/register', {
    email: uniqueEmail('it-payer'), password: 'TestPass12345', name: 'Payer',
  });
  const userId = reg.data.user.id;
  const password = 'it-terminal-password';

  // Подготовка в тестовой БД: включаем терминал и создаём pending-платёж.
  const tx = await withDb(async (db) => {
    await db.query(
      `UPDATE payment_providers
          SET enabled = true,
              config = jsonb_build_object('terminal_key', 'it-key', 'password', $1::text)
        WHERE code = 'tbank'`,
      [password]
    );
    const provider = (await db.query(`SELECT id FROM payment_providers WHERE code = 'tbank'`)).rows[0];
    const inset = await db.query(
      `INSERT INTO payment_transactions (user_id, provider_id, amount, currency, status)
       VALUES ($1, $2, 10, 'RUB', 'pending') RETURNING id`,
      [userId, provider.id]
    );
    return inset.rows[0];
  });

  const payload = {
    TerminalKey: 'it-key',
    OrderId: tx.id.replace(/-/g, ''),
    Success: true,
    Status: 'CONFIRMED',
    PaymentId: 'it-payment-' + Date.now(),
    Amount: 1000, // 10 ₽ в копейках
    ErrorCode: '0',
  };
  payload.Token = tbankToken(payload, password);

  const post = (body) =>
    fetch(`${base}/api/payments/webhook/tbank`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  // 1. Поддельная подпись отклоняется, баланс не меняется.
  const forged = await post({ ...payload, Token: 'deadbeef' });
  assert.equal(forged.status, 400);
  const afterForged = await withDb((db) =>
    db.query('SELECT balance FROM profiles WHERE id = $1', [userId]).then((r) => r.rows[0].balance)
  );
  assert.equal(Number(afterForged), 0);

  // 2. Валидное уведомление зачисляет 10 ₽.
  const first = await post(payload);
  assert.equal(first.status, 200);

  // 3. Повторное уведомление идемпотентно: второй раз деньги не начисляются.
  const second = await post(payload);
  assert.equal(second.status, 200);

  const state = await withDb(async (db) => ({
    balance: (await db.query('SELECT balance FROM profiles WHERE id = $1', [userId])).rows[0].balance,
    status: (await db.query('SELECT status FROM payment_transactions WHERE id = $1', [tx.id])).rows[0].status,
  }));
  assert.equal(Number(state.balance), 10, 'баланс зачислен ровно один раз');
  assert.equal(state.status, 'paid');
});
