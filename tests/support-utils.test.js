import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const {
  ticketNumber,
  parseTicketNumber,
  derivedTicketStatus,
  slaDueAt,
  canViewTicket,
} = await import('../server/supportUtils.js');
const { default: pool } = await import('../server/db.js');

after(async () => {
  await pool.end().catch(() => {});
});

test('номер тикета детерминирован по uuid и ищется по префиксу', () => {
  const row = { id: '3f2a9c1b-1111-2222-3333-444455556666' };
  assert.equal(ticketNumber(row), 'OK-3F2A9C1B');
  assert.equal(parseTicketNumber('OK-3f2a'), '3f2a');
  assert.equal(parseTicketNumber('OK-3F2A9C1B'), '3f2a9c1b');
  assert.equal(parseTicketNumber('random'), null);
  assert.equal(parseTicketNumber('OK-ZZ'), null);
});

test('устаревшие статусы отображаются в новом жизненном цикле', () => {
  assert.equal(derivedTicketStatus({ ticket_status: 'answered' }), 'waiting_user');
  assert.equal(
    derivedTicketStatus({ ticket_status: 'open', assigned_operator_id: null, first_response_at: null }),
    'new'
  );
  assert.equal(
    derivedTicketStatus({ ticket_status: 'open', assigned_operator_id: 'op-1', first_response_at: null }),
    'in_progress'
  );
  assert.equal(
    derivedTicketStatus({ ticket_status: 'open', assigned_operator_id: null, first_response_at: new Date() }),
    'open'
  );
  assert.equal(derivedTicketStatus({ ticket_status: 'closed' }), 'closed');
});

test('SLA зависит от приоритета', () => {
  const created = new Date('2026-01-01T00:00:00Z');
  const hours = (date) => (date.getTime() - created.getTime()) / 3600000;
  assert.equal(hours(slaDueAt(created, 'urgent')), 2);
  assert.equal(hours(slaDueAt(created, 'normal')), 24);
  assert.equal(hours(slaDueAt(created, 'low')), 72);
  assert.equal(hours(slaDueAt(created, 'unknown')), 24);
});

test('видимость тикета: оператор видит свои и общие, чужие — нет', () => {
  const operator = { id: 'op-1', role: 'operator' };
  const senior = { id: 'op-2', role: 'senior_operator' };
  const ticketMine = { is_support: true, assigned_operator_id: 'op-1' };
  const ticketOther = { is_support: true, assigned_operator_id: 'op-9' };
  const ticketFree = { is_support: true, assigned_operator_id: null };
  // Personal (non-support) conversation must never be visible through the
  // support ticket helpers, even to an admin.
  const personalChat = { is_support: false, assigned_operator_id: null };
  const admin = { id: 'ad-1', role: 'admin' };

  assert.equal(canViewTicket(ticketMine, operator), true);
  assert.equal(canViewTicket(ticketFree, operator), true);
  assert.equal(canViewTicket(ticketOther, operator), false);
  assert.equal(canViewTicket(ticketOther, senior), true);
  assert.equal(canViewTicket(ticketOther, operator, ['tickets.view_all']), true);
  assert.equal(canViewTicket(personalChat, admin), false);
});
