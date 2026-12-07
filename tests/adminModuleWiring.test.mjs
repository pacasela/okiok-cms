import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importSource } from './_bundle.mjs';

const runtime = await importSource('src/lib/okiokModules.tsx');
const { AdminModules } = await importSource('src/components/admin/AdminModules.tsx');
const SOURCE = fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src/components/admin/AdminModules.tsx'),
  'utf8'
);

test('AdminModules — настоящий React-компонент, подключённый к runtime module API', () => {
  assert.equal(typeof AdminModules, 'function');
  assert.match(SOURCE, /loadActiveModules/);
  assert.match(SOURCE, /moduleApi\.get<AdminModulesResponse>\('\/modules\/admin'\)/);
  assert.match(SOURCE, /isRuntimeModuleZip|isLegacyModuleZip/);
  assert.match(SOURCE, /reloadTemplates/);
});

test('moduleApi предоставляет CRUD-методы и установку архива', () => {
  for (const method of ['get', 'post', 'patch', 'del', 'installModule']) {
    assert.equal(typeof runtime.moduleApi[method], 'function', method);
  }
});

test('registerModule/unregisterModule обновляют реестр, страницы админки и маршруты', () => {
  const id = 'test-admin-wiring';
  runtime.unregisterModule(id);
  const before = runtime.getModuleAdminPages().length;
  runtime.registerModule({
    id,
    name: 'Тест',
    adminPages: [{ id: 'page-1', label: 'Тестовая страница', path: '/admin/test' }],
    routes: [{ path: '/api/test', method: 'GET' }],
    transforms: { cardTitle: (value) => `[${value}]` },
  });
  try {
    assert.equal(runtime.getModuleAdminPages().length, before + 1);
    assert.ok(runtime.getModuleAdminPages().some((p) => p.id === 'page-1'));
    assert.ok(runtime.getModuleRoutes().some((r) => r.path === '/api/test'));
    assert.equal(runtime.applyTransform('cardTitle', 'x'), '[x]');
  } finally {
    runtime.unregisterModule(id);
  }
  assert.ok(!runtime.getModuleAdminPages().some((p) => p.id === 'page-1'));
  assert.ok(!runtime.getModuleRoutes().some((r) => r.path === '/api/test'));
});
