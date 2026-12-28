import { test, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-unit-tests-only-0123456789abcdef';

const {
  ALL_PERMISSIONS,
  PERMISSION_CATALOG,
  defaultPermissionsForRole,
  hasPermission,
  isStaffRole,
} = await import('../server/permissions.js');
const { default: pool } = await import('../server/db.js');

after(async () => {
  await pool.end().catch(() => {});
});

test('admin получает все права через *', () => {
  const perms = defaultPermissionsForRole('admin');
  assert.deepEqual(perms, ['*']);
  assert.equal(hasPermission(perms, 'admin_requests.review'), true);
  assert.equal(hasPermission(perms, 'anything'), true);
});

test('оператор не получает финансовых и административных прав', () => {
  const perms = defaultPermissionsForRole('operator');
  assert.equal(hasPermission(perms, 'payments.view'), true);
  assert.equal(hasPermission(perms, 'payments.manual'), false);
  assert.equal(hasPermission(perms, 'admin_requests.create'), true);
  assert.equal(hasPermission(perms, 'admin_requests.review'), false);
  assert.equal(hasPermission(perms, 'staff.manage'), false);
  assert.equal(hasPermission(perms, 'audit.view'), false);
  assert.equal(hasPermission(perms, 'listings.delete'), false);
});

test('старший оператор дополнительно видит все тикеты и статистику', () => {
  const perms = defaultPermissionsForRole('senior_operator');
  assert.equal(hasPermission(perms, 'tickets.view_all'), true);
  assert.equal(hasPermission(perms, 'tickets.transfer'), true);
  assert.equal(hasPermission(perms, 'staff.stats'), true);
  assert.equal(hasPermission(perms, 'admin_requests.review'), false);
});

test('обычный пользователь не получает прав поддержки', () => {
  assert.deepEqual(defaultPermissionsForRole('user'), []);
  assert.equal(isStaffRole('user'), false);
  assert.equal(isStaffRole('operator'), true);
  assert.equal(isStaffRole('senior_operator'), true);
  assert.equal(isStaffRole('admin'), true);
});

test('каталог прав согласован', () => {
  assert.equal(ALL_PERMISSIONS.length, Object.keys(PERMISSION_CATALOG).length);
  assert.ok(ALL_PERMISSIONS.includes('admin_requests.review'));
  assert.equal(hasPermission([], 'tickets.view_all'), false);
  assert.equal(hasPermission(null, 'tickets.view_all'), false);
});
