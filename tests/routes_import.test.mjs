import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROUTES_DIR = path.join(ROOT, 'server', 'routes');

// Тесты не должны зависеть от server/.env: модули читают секреты при импорте.
process.env.JWT_SECRET ||= 'test-only-secret-not-for-production-0123456789';
process.env.DATABASE_URL ||= 'postgres://test:test@localhost:5432/test';

const routeFiles = fs.readdirSync(ROUTES_DIR)
  .filter((name) => name.endsWith('.js'))
  .sort();

test('route-файлы импортируются как Express Router без ошибок', async () => {
  assert.ok(routeFiles.length >= 30, `ожидалось много роутов, найдено ${routeFiles.length}`);
  for (const file of routeFiles) {
    const mod = await import(pathToFileURL(path.join(ROUTES_DIR, file)).href);
    assert.equal(typeof mod.default, 'function', `${file} должен экспортировать Router`);
  }
});

test('ключевые API-роуты присутствуют', () => {
  for (const required of ['auth.js', 'payments.js', 'reviews.js', 'complaints.js', 'listings.js']) {
    assert.ok(routeFiles.includes(required), `нет файла ${required}`);
  }
});

test('app.js монтирует auth и payments в API', () => {
  const app = fs.readFileSync(path.join(ROOT, 'server', 'app.js'), 'utf8');
  assert.match(app, /\/api\/auth/);
  assert.match(app, /paymentsRoutes/);
  assert.match(app, /\['\/payments', paymentsRoutes\]/);
});
