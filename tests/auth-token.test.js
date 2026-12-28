import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

// JWT_SECRET должен существовать до импорта server/auth.js (fail-closed).
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-unit-tests-only-0123456789abcdef';
const SECRET = process.env.JWT_SECRET;

const { signToken, verifyToken } = await import('../server/auth.js');
const { default: pool } = await import('../server/db.js');

after(async () => {
  await pool.end().catch(() => {});
});

test('session-токен валиден для API и невалиден как email-токен', () => {
  const token = signToken({ id: 'u1', role: 'user' });
  assert.equal(verifyToken(token, 'api').id, 'u1');
  assert.throws(() => verifyToken(token, 'email'));
});

test('email-токен нельзя использовать как сессию', () => {
  const token = jwt.sign(
    { id: 'u1', purpose: 'verify', type: 'email', aud: 'email' },
    SECRET,
    { expiresIn: '1h' }
  );
  assert.throws(() => verifyToken(token, 'api'));
  assert.equal(verifyToken(token, 'email').purpose, 'verify');
});

test('legacy-токен без aud/type: сессия принимается, email-назначение разделено', () => {
  const legacySession = jwt.sign({ id: 'u1', role: 'user' }, SECRET, { expiresIn: '1h' });
  assert.equal(verifyToken(legacySession, 'api').id, 'u1');
  assert.throws(() => verifyToken(legacySession, 'email'));

  const legacyEmail = jwt.sign({ id: 'u1', purpose: 'reset' }, SECRET, { expiresIn: '1h' });
  assert.equal(verifyToken(legacyEmail, 'email').purpose, 'reset');
  assert.throws(() => verifyToken(legacyEmail, 'api'));
});

test('поддельный токен (чужая подпись) отклоняется', () => {
  const forged = jwt.sign({ id: 'u1', type: 'session', aud: 'api' }, 'other-secret', { expiresIn: '1h' });
  assert.throws(() => verifyToken(forged, 'api'));
});

test('просроченный токен отклоняется', () => {
  const expired = jwt.sign(
    { id: 'u1', type: 'session', aud: 'api', exp: Math.floor(Date.now() / 1000) - 60 },
    SECRET
  );
  assert.throws(() => verifyToken(expired, 'api'));
});
