import { test, after } from 'node:test';
import assert from 'node:assert/strict';

// listings.js импортирует auth.js, который требует секрет при загрузке.
// Подключения к БД тест не делает: pool только создаётся.
process.env.JWT_SECRET ||= 'test-secret-0123456789abcdef0123456789abcdef';
process.env.DATABASE_URL ||= 'postgres://test:test@127.0.0.1:5432/test';
process.env.SENSITIVE_ENCRYPTION_KEY ||= 'test-sensitive-key-0123456789abcdef';

const { maskListingPhones } = await import('../server/routes/listings.js');
const { default: pool } = await import('../server/db.js');

after(async () => {
  await pool.end().catch(() => {});
});

const row = () => ({
  hide_phone: true,
  phone: '+79990001122',
  user_phone: '+79990003344',
  user_id: 'user-1',
});

test('hide_phone: гостю не отдаются ни телефон объявления, ни телефон профиля', () => {
  const r = row();
  maskListingPhones([r]);
  assert.equal(r.phone, null);
  assert.equal(r.user_phone, null);
});

test('hide_phone: владелец и админ видят телефон', () => {
  const owner = row();
  maskListingPhones([owner], 'user-1');
  assert.equal(owner.phone, '+79990001122');
  assert.equal(owner.user_phone, '+79990003344');

  const admin = row();
  maskListingPhones([admin], null, true);
  assert.equal(admin.phone, '+79990001122');
  assert.equal(admin.user_phone, '+79990003344');
});

test('без hide_phone телефон остаётся публичным', () => {
  const r = { ...row(), hide_phone: false };
  maskListingPhones([r]);
  assert.equal(r.phone, '+79990001122');
  assert.equal(r.user_phone, '+79990003344');
});
