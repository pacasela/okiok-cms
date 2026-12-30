import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CREATABLE_ROLES,
  ROLE_DEFAULT_NAMES,
  normalizeNewAccountInput,
} from '../server/adminAccounts.js';

test('admin account: нормализует email и имя по умолчанию для роли', () => {
  const res = normalizeNewAccountInput({
    email: '  Support.Test@OkiOk.RU ',
    password: 'StrongPass123!',
    role: 'operator',
    phone: '+7 900 000-00-00',
  });
  assert.ok(res.value);
  assert.equal(res.value.email, 'support.test@okiok.ru');
  assert.equal(res.value.role, 'operator');
  assert.equal(res.value.name, ROLE_DEFAULT_NAMES.operator);
  assert.equal(res.value.phone, '+7 900 000-00-00');
});

test('admin account: поддерживает все роли, включая старшего оператора и админа', () => {
  for (const role of ['user', 'business', 'operator', 'senior_operator', 'admin']) {
    assert.ok(CREATABLE_ROLES.includes(role));
    const res = normalizeNewAccountInput({
      email: `${role}@example.com`,
      password: 'StrongPass123!',
      role,
    });
    assert.ok(res.value, `роль ${role} должна приниматься`);
    assert.equal(res.value.name, ROLE_DEFAULT_NAMES[role]);
  }
});

test('admin account: отклоняет некорректный email, короткий пароль и чужую роль', () => {
  assert.match(normalizeNewAccountInput({ email: 'not-an-email', password: 'StrongPass123!' }).error, /email/i);
  assert.match(normalizeNewAccountInput({ email: 'a@b.ru', password: 'short' }).error, /8 символов/);
  assert.match(normalizeNewAccountInput({ email: 'a@b.ru', password: 'StrongPass123!', role: 'root' }).error, /роль/i);
  assert.match(normalizeNewAccountInput({ email: 'a@b.ru', password: 'x'.repeat(73) }).error, /72/);
});

test('admin account: сохраняет введённое имя и не пропускает слишком длинные поля', () => {
  const ok = normalizeNewAccountInput({
    email: 'moderator@example.com',
    password: 'StrongPass123!',
    role: 'senior_operator',
    name: '  Анна Модератор  ',
  });
  assert.equal(ok.value.name, 'Анна Модератор');
  assert.match(
    normalizeNewAccountInput({ email: 'a@b.ru', password: 'StrongPass123!', name: 'x'.repeat(121) }).error,
    /Имя/
  );
});
