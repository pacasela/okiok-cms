import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// JWT_SECRET должен существовать до импорта server/auth.js (fail-closed).
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-unit-tests-only-0123456789abcdef';

const { parseSeoSlug, activatePackageContents } = await import('../server/routes/userServices.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Минимальный фейковый клиент pg: возвращает предсказуемые строки и пишет
 * все SQL в журнал, чтобы проверить реальные побочные эффекты пакета без БД.
 */
function fakeClient({ existingChildCode = null } = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, params = []) {
      calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
      if (/^SELECT id FROM paid_services WHERE code = \$1 AND is_active = true/.test(sql)) {
        return { rows: [{ id: `boost-${params[0]}` }] };
      }
      if (/^SELECT id FROM paid_services WHERE code = \$1/.test(sql)) {
        return { rows: [{ id: `svc-${params[0]}` }] };
      }
      if (sql.includes('FROM company_service_orders') && sql.includes('FOR UPDATE')) {
        const code = params[1];
        // Имитируем уже активную дочернюю услугу co_seo при продлении.
        if (existingChildCode && code === `svc-${existingChildCode}`) {
          return { rows: [{ id: 'existing-child-order' }] };
        }
        return { rows: [] };
      }
      if (sql.includes('FROM listings') && sql.includes('company_id = $1')) {
        return { rows: [{ id: 'co-listing-1' }] };
      }
      if (sql.includes('FROM listings') && sql.includes('user_id = $1')) {
        return { rows: [] };
      }
      return { rows: [] };
    },
  };
}

test('parseSeoSlug: нормализует корректный адрес и отклоняет некорректный', () => {
  assert.equal(parseSeoSlug('  moy-magazin  '), 'moy-magazin');
  assert.equal(parseSeoSlug('shop-2026'), 'shop-2026');
  for (const bad of ['', 'ab', 'кириллица', 'a--b', 'a b', 'Shop-2026']) {
    assert.throws(() => parseSeoSlug(bad), (e) => e.status === 400, `должен отклонять: ${bad}`);
  }
});

test('миграция 138 добавляет parent_order_id и три пакета компаний', () => {
  const sql = fs.readFileSync(path.join(root, 'db/migrations/138_company_packages.sql'), 'utf8');
  assert.match(sql, /parent_order_id/);
  for (const code of ['pkg_basic', 'pkg_advanced', 'pkg_premium']) {
    assert.ok(sql.includes(`'${code}'`), `в миграции должен быть пакет ${code}`);
  }
});

test('pkg_advanced создаёт дочерние заказы с price=0, SEO, fast-track, рекламу и бусты', async () => {
  const client = fakeClient();
  const expiresAt = new Date('2027-01-30T00:00:00Z');
  await activatePackageContents(client, {
    packageCode: 'pkg_advanced',
    companyId: 'co1',
    userId: 'u1',
    parentOrderId: 'order-1',
    expiresAt,
    cleanSlug: 'moy-magazin',
  });

  const sqls = client.calls.map((c) => c.sql);
  const inserts = client.calls.filter((c) => c.sql.includes('INSERT INTO company_service_orders'));
  assert.equal(inserts.length, 6, '6 дочерних услуг из состава pkg_advanced');
  for (const ins of inserts) {
    assert.ok(ins.sql.includes("'active', 0"), 'дочерняя услуга бесплатна');
    assert.ok(ins.sql.includes('parent_order_id'), 'дочерняя услуга привязана к пакету');
    assert.equal(ins.params[3], 'order-1');
  }
  const seoInsert = inserts.find((c) => c.params[1] === 'svc-co_seo');
  assert.equal(seoInsert.params[5], 'moy-magazin');
  const verifiedInsert = inserts.find((c) => c.params[1] === 'svc-co_verified');
  assert.equal(verifiedInsert.params[6], true, 'ускоренная верификация');

  assert.ok(sqls.some((s) => s.includes('INSERT INTO company_shop_promotions') && s.includes('GREATEST')));
  const boosts = client.calls.filter((c) => c.sql.includes('INSERT INTO company_boosts'));
  assert.deepEqual(boosts.map((c) => c.params[2]), ['top', 'highlight']);
  // 2 bump + 3 highlight, по одному применено к объявлению компании → 1 + 2 кредита.
  const credits = client.calls.filter(
    (c) => c.sql.includes('INSERT INTO user_service_orders') && c.sql.includes('VALUES ($1, $2, NULL')
  );
  assert.equal(credits.length, 3, 'остаток бустов уходит в кредиты владельца');
});

test('продление пакета продлевает существующую дочернюю услугу, а не дублирует', async () => {
  const client = fakeClient({ existingChildCode: 'co_seo' });
  const expiresAt = new Date('2027-03-01T00:00:00Z');
  await activatePackageContents(client, {
    packageCode: 'pkg_advanced',
    companyId: 'co1',
    userId: 'u1',
    parentOrderId: 'order-2',
    expiresAt,
    cleanSlug: 'moy-magazin',
  });

  const update = client.calls.find(
    (c) => c.sql.startsWith('UPDATE company_service_orders') && c.sql.includes('GREATEST(expires_at')
  );
  assert.ok(update, 'активная дочерняя услуга продлевается');
  assert.deepEqual(update.params, ['existing-child-order', expiresAt, 'order-2', 'moy-magazin', false]);
  const seoInsert = client.calls.find(
    (c) => c.sql.includes('INSERT INTO company_service_orders') && c.params[1] === 'svc-co_seo'
  );
  assert.equal(seoInsert, undefined, 'дубликата co_seo не создаётся');
});
