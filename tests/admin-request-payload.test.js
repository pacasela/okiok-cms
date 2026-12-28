import { test, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-unit-tests-only-0123456789abcdef';

const { normalizeAdminRequestPayload } = await import('../server/adminRequests.js');
const { default: pool } = await import('../server/db.js');

after(async () => {
  await pool.end().catch(() => {});
});

const base = { ticket_id: 't1', reason: 'Ошибочное списание средств' };

test('возврат платежа требует payment_id', () => {
  const r = normalizeAdminRequestPayload({ ...base, action_type: 'refund_payment' });
  assert.ok(r.error);
  const ok = normalizeAdminRequestPayload({
    ...base,
    action_type: 'refund_payment',
    payment_id: 'pay-1',
  });
  assert.equal(ok.error, undefined);
  assert.equal(ok.value.payment_id, 'pay-1');
});

test('начисление требует пользователя и положительную сумму', () => {
  assert.ok(normalizeAdminRequestPayload({ ...base, action_type: 'balance_credit' }).error);
  assert.ok(
    normalizeAdminRequestPayload({
      ...base,
      action_type: 'balance_credit',
      target_user_id: 'u1',
      amount: -10,
    }).error
  );
  const ok = normalizeAdminRequestPayload({
    ...base,
    action_type: 'balance_credit',
    target_user_id: 'u1',
    amount: '150.555',
  });
  assert.equal(ok.value.amount, 150.56);
  assert.equal(ok.value.direction, 'credit');
});

test('списание выставляет направление debit', () => {
  const r = normalizeAdminRequestPayload({
    ...base,
    action_type: 'balance_debit',
    target_user_id: 'u1',
    amount: 50,
  });
  assert.equal(r.value.direction, 'debit');
});

test('причина обязательна и не может быть слишком короткой', () => {
  const r = normalizeAdminRequestPayload({ ...base, reason: 'x', action_type: 'other' });
  assert.ok(r.error);
});

test('изменение статуса платежа ограничено возвратом', () => {
  const bad = normalizeAdminRequestPayload({
    ...base,
    action_type: 'payment_status_change',
    payment_id: 'p1',
    params: { new_status: 'failed' },
  });
  assert.ok(bad.error);
  const ok = normalizeAdminRequestPayload({
    ...base,
    action_type: 'payment_status_change',
    payment_id: 'p1',
    params: { new_status: 'refunded' },
  });
  assert.equal(ok.value.params.new_status, 'refunded');
});

test('недопустимый тип действия отклоняется', () => {
  assert.ok(normalizeAdminRequestPayload({ ...base, action_type: 'hack_the_planet' }).error);
});

test('сумма ограничена сверху', () => {
  const r = normalizeAdminRequestPayload({
    ...base,
    action_type: 'balance_credit',
    target_user_id: 'u1',
    amount: 10_000_001,
  });
  assert.ok(r.error);
});
