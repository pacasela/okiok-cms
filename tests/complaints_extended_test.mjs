// Расширенные жалобы: story/review/product + реальные действия модерации.
//
// ВСЁ внутри одной транзакции: миграция 104 применяется в BEGIN и откатывается
// в конце. Скрипт безопасен на боевой БД — данные не меняются. Роуты Calling
// через временный Express-сервер; пул подменён так, чтобы BEGIN/COMMIT роутов
// уходили в SAVEPOINT нашей внешней транзакции (как в company_verification_test).
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { fileURLToPath } from 'node:url';

import pool from '../server/db.js';
import { signToken, createSession } from '../server/auth.js';
import complaintsRouter from '../server/routes/complaints.js';
import operatorRouter from '../server/routes/operator.js';
import adminRouter from '../server/routes/admin.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationSql = fs.readFileSync(
  path.join(here, '..', 'db', 'migrations', '104_complaints_extended.sql'),
  'utf8'
);

let failures = 0;
const check = (name, cond, extra = '') => {
  if (!cond) failures += 1;
  console.log((cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' :: ' + extra : ''));
};

// ---------------------------------------------------------------------------
// Транзакция и подмена пула
// ---------------------------------------------------------------------------
const txClient = await pool.connect();
await txClient.query('BEGIN');

const originalConnect = pool.connect;
const originalQuery = pool.query;
const scopedClient = {
  query(sql, params) {
    const s = String(sql).trim();
    if (/^BEGIN\b/i.test(s)) return txClient.query('SAVEPOINT route_tx');
    if (/^COMMIT\b/i.test(s)) return txClient.query('RELEASE SAVEPOINT route_tx');
    if (/^ROLLBACK\b/i.test(s)) return txClient.query('ROLLBACK TO SAVEPOINT route_tx');
    return txClient.query(sql, params);
  },
  release() {},
};
pool.connect = async () => scopedClient;
pool.query = (sql, params) => txClient.query(sql, params);

const app = express();
app.use(express.json());
app.use('/api/complaints', complaintsRouter);
app.use('/api/operator', operatorRouter);
app.use('/api/admin', adminRouter);
app.use((err, req, res, next) => {
  res.status(err.status || 500).json({ error: err.publicMessage || err.message });
});
const server = http.createServer(app);
let base = '';

async function api(method, url, token, body) {
  const res = await fetch(base + url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { /* not json */ }
  // Уведомления из роутов fire-and-forget — даём им kicked-off запросам
  // завершиться внутри нашей транзакции.
  await new Promise((resolve) => setTimeout(resolve, 60));
  return { status: res.status, body: parsed, text };
}

try {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;

  // -------------------------------------------------------------------------
  // Миграция 104 (дважды — проверка идемпотентности)
  // -------------------------------------------------------------------------
  await txClient.query(migrationSql);
  await txClient.query(migrationSql);

  const columnNames = (table) => txClient.query(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1`, [table]
  ).then((r) => r.rows.map((x) => x.column_name));

  const complaintCols = await columnNames('complaints');
  check('migration adds story_id/review_id/moderation_action',
    ['story_id', 'review_id', 'moderation_action'].every((c) => complaintCols.includes(c)));
  check('migration adds companies.blocked_reason',
    (await columnNames('companies')).includes('blocked_reason'));

  const genExpr = (await txClient.query(
    `SELECT pg_get_expr(d.adbin, d.adrelid) AS expr
       FROM pg_attribute a JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE a.attrelid = 'public.complaints'::regclass AND a.attname = 'target_id'`
  )).rows[0]?.expr || '';
  check('generated target_id handles story and review',
    genExpr.includes('story_id') && genExpr.includes('review_id'), genExpr.slice(0, 160));

  check('unique partial index from 086 restored', (await txClient.query(
    `SELECT 1 FROM pg_indexes WHERE indexname = 'complaints_reporter_target_id_unique'`
  )).rowCount === 1);
  check('indexes on story_id/review_id', (await txClient.query(
    `SELECT 1 FROM pg_indexes
      WHERE schemaname='public' AND tablename='complaints'
        AND indexname IN ('idx_complaints_story_id','idx_complaints_review_id')`
  )).rowCount === 2);
  check('target_type CHECK allows story', (await txClient.query(
    `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE conname='complaints_target_type_check' AND conrelid='public.complaints'::regclass`
  )).rows[0]?.def.includes('story') === true);
  check('review_id FK with ON DELETE SET NULL', (await txClient.query(
    `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE conname='complaints_review_id_fkey' AND conrelid='public.complaints'::regclass`
  )).rows[0]?.def.includes('ON DELETE SET NULL') === true);

  // -------------------------------------------------------------------------
  // Тестовые данные
  // -------------------------------------------------------------------------
  const ts = Date.now();
  const tag = `ce${ts}`;
  const mkUser = async (suffix, role = 'user') => (await txClient.query(
    `INSERT INTO profiles (email, name, role, balance)
     VALUES ($1, $2, $3, 0) RETURNING id`,
    [`__${tag}_${suffix}@test.local`, `CE ${suffix}`, role]
  )).rows[0].id;

  const reporterId = await mkUser('reporter');
  const ownerId = await mkUser('owner');
  const storyAuthorId = await mkUser('storyauthor');
  const reviewerId = await mkUser('reviewer');
  const operatorId = await mkUser('operator', 'operator');
  const adminId = await mkUser('admin', 'admin');

  const mkCompany = async (suffix, userId = ownerId) => (await txClient.query(
    `INSERT INTO companies (user_id, name, slug, status, is_active)
     VALUES ($1, $2, $3, 'active', true) RETURNING *`,
    [userId, `CE ${suffix}`, `__${tag}_${suffix}`]
  )).rows[0];
  const mkListing = async (suffix, userId = ownerId) => (await txClient.query(
    `INSERT INTO listings (title, slug, price, status, user_id)
     VALUES ($1, $2, 100, 'active', $3) RETURNING *`,
    [`CE ${suffix}`, `__${tag}_${suffix}`, userId]
  )).rows[0];

  const store = await mkCompany('store');
  const storeToBlock = await mkCompany('storetoblock');
  const listing = await mkListing('listing');
  const listingToDelete = await mkListing('todelete');

  const companyStory = (await txClient.query(
    `INSERT INTO company_stories (company_id, media_url, caption)
     VALUES ($1, $2, $3) RETURNING *`,
    [store.id, `https://example.test/${tag}/cs.jpg`, 'Company story']
  )).rows[0];
  const userStory = (await txClient.query(
    `INSERT INTO user_stories (user_id, media_url, caption)
     VALUES ($1, $2, $3) RETURNING *`,
    [storyAuthorId, `https://example.test/${tag}/us.jpg`, 'User story']
  )).rows[0];
  const review = (await txClient.query(
    `INSERT INTO reviews (reviewer_id, target_user_id, company_id, title, rating, comment)
     VALUES ($1, $2, $3, 'CE review', 5, 'CE comment text') RETURNING *`,
    [reviewerId, ownerId, store.id]
  )).rows[0];

  const conversation = (await txClient.query(
    `INSERT INTO conversations (buyer_id, seller_id, subject)
     VALUES ($1, $2, $3) RETURNING *`,
    [reporterId, ownerId, 'CE chat']
  )).rows[0];
  const message = (await txClient.query(
    `INSERT INTO messages (conversation_id, sender_id, body)
     VALUES ($1, $2, $3) RETURNING *`,
    [conversation.id, ownerId, 'CE message body']
  )).rows[0];

  const tokens = {};
  for (const [key, id, role] of [
    ['reporter', reporterId, 'user'],
    ['operator', operatorId, 'operator'],
    ['admin', adminId, 'admin'],
  ]) {
    const token = signToken({ id, role });
    await createSession(id, token);
    tokens[key] = token;
  }

  // -------------------------------------------------------------------------
  // Подача жалоб: story / review / product-алиас / валидация
  // -------------------------------------------------------------------------
  const fileComplaint = (payload) =>
    api('POST', '/api/complaints', tokens.reporter, payload);

  const storyComplaint = await fileComplaint({
    target_type: 'story', story_id: companyStory.id, reason: 'Сторис нарушает правила',
  });
  check('complaint on company story created', storyComplaint.status === 201 &&
    storyComplaint.body?.complaint?.target_type === 'story', storyComplaint.text.slice(0, 200));
  check('story target_id points to story',
    storyComplaint.body?.complaint?.target_id === companyStory.id);
  const storyComplaintId = storyComplaint.body?.complaint?.id;

  const storyDup = await fileComplaint({
    target_type: 'story', story_id: companyStory.id, reason: 'Ещё раз',
  });
  check('story complaint deduplicated', storyDup.status === 409, String(storyDup.status));

  const userStoryComplaint = await fileComplaint({
    target_type: 'story', story_id: userStory.id, reason: 'Другая сторис',
  });
  check('complaint on user story created', userStoryComplaint.status === 201 &&
    userStoryComplaint.body?.complaint?.target_id === userStory.id);
  const userStoryComplaintId = userStoryComplaint.body?.complaint?.id;

  const reviewComplaint = await fileComplaint({
    target_type: 'review', review_id: review.id, reason: 'Отзыв нарушает правила',
  });
  check('complaint on review created', reviewComplaint.status === 201 &&
    reviewComplaint.body?.complaint?.target_type === 'review', reviewComplaint.text.slice(0, 200));
  check('review target_id points to review',
    reviewComplaint.body?.complaint?.target_id === review.id);
  const reviewComplaintId = reviewComplaint.body?.complaint?.id;

  const reviewDup = await fileComplaint({
    target_type: 'review', review_id: review.id, reason: 'Ещё раз',
  });
  check('review complaint deduplicated', reviewDup.status === 409, String(reviewDup.status));

  const productComplaint = await fileComplaint({
    target_type: 'product', product_id: listingToDelete.id, reason: 'Товар нарушает правила',
  });
  check('product alias stored as listing', productComplaint.status === 201 &&
    productComplaint.body?.complaint?.target_type === 'listing' &&
    productComplaint.body?.complaint?.target_id === listingToDelete.id,
    productComplaint.text.slice(0, 200));
  const productComplaintId = productComplaint.body?.complaint?.id;

  const storeComplaint = await fileComplaint({
    target_type: 'store', store_id: storeToBlock.id, reason: 'Магазин нарушает правила',
  });
  check('store complaint created', storeComplaint.status === 201);
  const storeComplaintId = storeComplaint.body?.complaint?.id;

  const messageComplaint = await fileComplaint({
    target_type: 'message', message_id: message.id, reason: 'Сообщение нарушает правила',
  });
  check('message complaint created', messageComplaint.status === 201);
  const messageComplaintId = messageComplaint.body?.complaint?.id;

  check('unknown target_type rejected', (await fileComplaint({
    target_type: 'wat', story_id: companyStory.id, reason: 'x',
  })).status === 400);
  check('missing story rejected', (await fileComplaint({
    target_type: 'story', story_id: '00000000-0000-4000-8000-000000000000', reason: 'x',
  })).status === 404);
  check('two targets rejected', (await fileComplaint({
    target_type: 'story', story_id: companyStory.id, review_id: review.id, reason: 'x',
  })).status === 400);

  const mine = await api('GET', '/api/complaints/my', tokens.reporter);
  const myRows = mine.body?.complaints || [];
  check('GET /my expands story target_name',
    myRows.some((c) => c.id === storyComplaintId && c.target_name === 'Company story'));
  check('GET /my expands review target_name',
    myRows.some((c) => c.id === reviewComplaintId && c.target_name === 'CE review'));

  // -------------------------------------------------------------------------
  // Модерация: реальные действия
  // -------------------------------------------------------------------------
  const resolve = (id, action, moderator_comment) => api(
    'POST', `/api/operator/complaints/${id}/resolve`, tokens.operator,
    { action, moderator_comment }
  );

  const deleted = await resolve(productComplaintId, 'delete_listing', 'запрещённый товар');
  check('delete_listing resolves complaint', deleted.status === 200 &&
    deleted.body?.complaint?.status === 'resolved', deleted.text.slice(0, 200));
  check('delete_listing reports action and target',
    deleted.body?.action === 'delete_listing' &&
    deleted.body?.target?.type === 'listing' &&
    deleted.body?.target?.id === listingToDelete.id);
  check('delete_listing blocks the listing', (await txClient.query(
    `SELECT status FROM listings WHERE id = $1`, [listingToDelete.id]
  )).rows[0]?.status === 'blocked');
  check('delete_listing notifies listing owner', (await txClient.query(
    `SELECT 1 FROM notifications WHERE user_id = $1 AND title = 'Объявление заблокировано'`,
    [ownerId]
  )).rowCount > 0);

  const storeBlocked = await resolve(storeComplaintId, 'block_store', 'продажа запрещенного');
  check('block_store resolves complaint', storeBlocked.status === 200 &&
    storeBlocked.body?.complaint?.status === 'resolved', storeBlocked.text.slice(0, 200));
  const storeAfter = (await txClient.query(
    `SELECT is_active, blocked_reason FROM companies WHERE id = $1`, [storeToBlock.id]
  )).rows[0];
  check('block_store deactivates store and saves reason',
    storeAfter?.is_active === false && storeAfter?.blocked_reason === 'продажа запрещенного',
    JSON.stringify(storeAfter));
  check('block_store notifies store owner', (await txClient.query(
    `SELECT 1 FROM notifications WHERE user_id = $1 AND title = 'Магазин заблокирован'`,
    [ownerId]
  )).rowCount > 0);

  const msgDeleted = await resolve(messageComplaintId, 'delete_message', 'оскорбление');
  check('delete_message resolves complaint', msgDeleted.status === 200 &&
    msgDeleted.body?.complaint?.status === 'resolved', msgDeleted.text.slice(0, 200));
  check('delete_message removes only the reported message', (await txClient.query(
    `SELECT 1 FROM messages WHERE id = $1`, [message.id]
  )).rowCount === 0);
  check('delete_message notifies message author', (await txClient.query(
    `SELECT 1 FROM notifications WHERE user_id = $1 AND title = 'Сообщение удалено модератором'`,
    [ownerId]
  )).rowCount > 0);

  const companyStoryHidden = await resolve(storyComplaintId, 'hide_story', 'нелегальный контент');
  check('hide_story resolves complaint', companyStoryHidden.status === 200 &&
    companyStoryHidden.body?.complaint?.status === 'resolved',
    companyStoryHidden.text.slice(0, 200));
  check('hide_story deactivates company story', (await txClient.query(
    `SELECT is_active FROM company_stories WHERE id = $1`, [companyStory.id]
  )).rows[0]?.is_active === false);
  check('hide_story notifies story author (company owner)', (await txClient.query(
    `SELECT 1 FROM notifications WHERE user_id = $1 AND title = 'Сторис скрыта модератором'`,
    [ownerId]
  )).rowCount > 0);

  const userStoryHidden = await resolve(userStoryComplaintId, 'hide_story', 'спам');
  check('hide_story deactivates user story', userStoryHidden.status === 200 &&
    (await txClient.query(
      `SELECT is_active FROM user_stories WHERE id = $1`, [userStory.id]
    )).rows[0]?.is_active === false);
  check('hide_story notifies user story author', (await txClient.query(
    `SELECT 1 FROM notifications WHERE user_id = $1 AND title = 'Сторис скрыта модератором'`,
    [storyAuthorId]
  )).rowCount > 0);

  const reviewHidden = await resolve(reviewComplaintId, 'hide_review', 'некорректный отзыв');
  check('hide_review resolves complaint', reviewHidden.status === 200 &&
    reviewHidden.body?.complaint?.status === 'resolved', reviewHidden.text.slice(0, 200));
  const reviewAfter = (await txClient.query(
    `SELECT status, moderation_reason FROM reviews WHERE id = $1`, [review.id]
  )).rows[0];
  check('hide_review hides the review', reviewAfter?.status === 'hidden' &&
    reviewAfter?.moderation_reason === 'некорректный отзыв', JSON.stringify(reviewAfter));
  check('hide_review notifies review author', (await txClient.query(
    `SELECT 1 FROM notifications WHERE user_id = $1 AND title = 'Отзыв скрыт модератором'`,
    [reviewerId]
  )).rowCount > 0);

  // Старые действия остаются в whitelist (Connector оператора).
  const legacyListing = await mkListing('legacy');
  const legacyComplaint = await fileComplaint({
    target_type: 'listing', listing_id: legacyListing.id, reason: 'старый action',
  });
  const legacy = await resolve(legacyComplaint.body.complaint.id, 'block_listing', 'старое действие');
  check('legacy block_listing still works', legacy.status === 200 &&
    legacy.body?.action === 'block_listing' &&
    (await txClient.query(`SELECT status FROM listings WHERE id = $1`, [legacyListing.id]))
      .rows[0]?.status === 'blocked');

  const dismissTarget = await mkListing('dismiss');
  const dismissComplaint = await fileComplaint({
    target_type: 'listing', listing_id: dismissTarget.id, reason: 'отклонить',
  });
  const dismissed = await resolve(dismissComplaint.body.complaint.id, 'dismiss', 'не подтвердилось');
  check('legacy dismiss still works', dismissed.status === 200 &&
    dismissed.body?.action === 'dismiss');

  check('invalid action rejected', (await resolve(dismissComplaint.body.complaint.id, 'nuke'))
    .status === 400);
  check('already resolved complaint cannot be resolved twice',
    (await resolve(dismissComplaint.body.complaint.id, 'dismiss')).status === 400);

  // Админский endpoint использует ту же логику модерации.
  const adminTarget = await mkListing('adminresolve');
  const adminComplaint = await fileComplaint({
    target_type: 'listing', listing_id: adminTarget.id, reason: 'через админку',
  });
  const adminList = await api('GET', '/api/admin/complaints', tokens.admin);
  check('admin complaints list includes new types', adminList.status === 200 &&
    (adminList.body?.complaints || []).some((c) => c.id === reviewComplaintId &&
      typeof c.target_name === 'string'));
  const adminResolved = await api(
    'POST', `/api/admin/complaints/${adminComplaint.body.complaint.id}/resolve`,
    tokens.admin, { action: 'delete_listing', moderator_comment: 'решение админа' }
  );
  check('admin resolve applies the same actions', adminResolved.status === 200 &&
    adminResolved.body?.action === 'delete_listing' &&
    (await txClient.query(`SELECT status FROM listings WHERE id = $1`, [adminTarget.id]))
      .rows[0]?.status === 'blocked', adminResolved.text.slice(0, 200));

  // Все жалобы из теста помечены resolved и имеют записанный action.
  const ids = [
    storyComplaintId, userStoryComplaintId, reviewComplaintId, productComplaintId,
    storeComplaintId, messageComplaintId,
  ];
  const state = await txClient.query(
    `SELECT id, status, moderation_action FROM complaints WHERE id = ANY($1::uuid[])`,
    [ids]
  );
  check('all moderated complaints are resolved with action logged',
    state.rows.length === ids.length &&
    state.rows.every((r) => r.status === 'resolved' && !!r.moderation_action),
    JSON.stringify(state.rows.map((r) => [r.status, r.moderation_action])));
} catch (e) {
  failures += 1;
  console.error('FAIL unexpected error:', e?.stack || e);
} finally {
  await txClient.query('ROLLBACK');
  pool.connect = originalConnect;
  pool.query = originalQuery;
  // Node 22 fetch держит keep-alive сокеты — без этого close() ждёт их закрытия.
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
  // Наш txClient всё ещё арендован пулом — иначе pool.end() ждёт его вечно.
  txClient.release();
  await pool.end();
  console.log(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`);
  process.exitCode = failures ? 1 : 0;
}
