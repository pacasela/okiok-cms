import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createScenario,
  nextScenarioVersion,
  updateScenario,
  upsertPhotoRule,
  publishScenario,
  archiveScenario,
  invalidateScenarioCache,
} from '../server/lib/scenario.js';

const ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CATEGORY = '11111111-1111-4111-8111-111111111111';

function recordingDb(row = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes('COALESCE(MAX(version)')) return { rows: [{ next: 4 }] };
      return { rows: [{ ...row, id: ID }] };
    },
    async connect() {
      const tx = [];
      return {
        async query(sql, params) {
          tx.push({ sql, params });
          return { rows: [{ id: ID, ...row }] };
        },
        release() { tx.push({ sql: 'RELEASE' }); },
        tx,
      };
    },
  };
}

test('createScenario: без категории и ключа — 400', async () => {
  await assert.rejects(
    () => createScenario({ scenario_key: 'sale' }, { db: recordingDb() }),
    (err) => err.status === 400
  );
  await assert.rejects(
    () => createScenario({ category_id: CATEGORY }, { db: recordingDb() }),
    (err) => err.status === 400
  );
});

test('createScenario: версия, статус draft и нормализованный config попадают в INSERT', async () => {
  const db = recordingDb();
  await createScenario({
    category_id: CATEGORY,
    scenario_key: 'rent',
    version: 7,
    title: 'Аренда',
    config: { steps: [{ id: 'photos', kind: 'photos', title: 'Фото' }] },
  }, { db });
  const insert = db.calls.find((c) => c.sql.startsWith('INSERT INTO publication_scenarios'));
  assert.ok(insert, 'ожидался INSERT');
  assert.equal(insert.params[0], CATEGORY);
  assert.equal(insert.params[1], 'rent');
  assert.equal(insert.params[2], 7);
  assert.ok(insert.sql.includes("'draft'"));
  const config = JSON.parse(insert.params[8]);
  assert.equal(config.steps[0].id, 'photos');
  assert.ok(config.steps[0].title, 'config сериализован с нормализованными шагами');
});

test('nextScenarioVersion: берёт MAX(version)+1 из БД', async () => {
  const db = recordingDb();
  assert.equal(await nextScenarioVersion(CATEGORY, 'sale', db), 4);
  assert.ok(db.calls[0].sql.includes('MAX(version)'));
});

test('updateScenario: в SET попадают только разрешённые поля', async () => {
  const db = recordingDb();
  await updateScenario(ID, { title: 'Новое', evil: 'DROP TABLE users' }, { db });
  const update = db.calls.find((c) => c.sql.startsWith('UPDATE publication_scenarios'));
  assert.ok(update);
  assert.ok(update.sql.includes('title = $2'));
  assert.ok(!update.sql.includes('evil'));
  assert.ok(!update.params.includes('DROP TABLE users'));
});

test('upsertPhotoRule: валидация ключа и названия', async () => {
  await assert.rejects(
    () => upsertPhotoRule(ID, { title: 'Без ключа' }, { db: recordingDb() }),
    (err) => err.status === 400
  );
  await assert.rejects(
    () => upsertPhotoRule(ID, { rule_key: 'facade' }, { db: recordingDb() }),
    (err) => err.status === 400
  );
});

test('publishScenario: BEGIN/COMMIT на одном клиенте и сброс кэша', async () => {
  invalidateScenarioCache();
  const db = recordingDb({ category_id: CATEGORY, status: 'draft' });
  let captured;
  const originalConnect = db.connect;
  db.connect = async () => {
    const client = await originalConnect.call(db);
    captured = client.tx;
    return client;
  };
  const published = await publishScenario(ID, { db });
  assert.ok(published);
  assert.equal(captured[0].sql, 'BEGIN');
  assert.equal(captured[1].sql.includes('is_default = false'), true);
  assert.equal(captured[2].sql.includes("status = 'active'"), true);
  assert.equal(captured[3].sql, 'COMMIT');
  assert.equal(captured[4].sql, 'RELEASE');
});

test('archiveScenario: переводит сценарий в archived', async () => {
  const db = recordingDb({ status: 'active' });
  await archiveScenario(ID, { db });
  const update = db.calls.find((c) => c.sql.startsWith('UPDATE publication_scenarios'));
  assert.ok(update.sql.includes("status = 'archived'"));
  assert.ok(update.sql.includes('is_default = false'));
});
