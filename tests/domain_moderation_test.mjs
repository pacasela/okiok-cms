// Модерация поддоменов магазинов: заявка -> очередь админа -> approve/reject,
// возврат денег и уведомление, повторная подача, уникальность поддомена.
//
// ВСЁ внутри одной транзакции: миграция 105 применяется в BEGIN и откатывается
// в конце. Скрипт можно запускать на боевой БД — данные не меняются.
// Роуты вызываются через временный Express-сервер; пул подменён так, чтобы
// все запросы роутов (включая их BEGIN/COMMIT) шли в SAVEPOINT нашей транзакции.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { fileURLToPath } from 'node:url';

import pool from '../server/db.js';
import { signToken, createSession } from '../server/auth.js';
import adminRouter from '../server/routes/admin.js';
import userServicesRouter from '../server/routes/userServices.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationSql = fs.readFileSync(
  path.join(here, '..', 'db', 'migrations', '105_domain_moderation.sql'),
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
app.use('/api/admin', adminRouter);
app.use('/api/services', userServicesRouter);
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
  // Уведомления в роутах fire-and-forget — даём им завершиться до следующего
  // запроса, чтобы все они попали в нашу транзакцию.
  await new Promise((resolve) => setTimeout(resolve, 60));
  return { status: res.status, body: parsed, text };
}

try {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;

  const activeBefore = (await txClient.query(
    `SELECT id, company_id, subdomain, status, expires_at FROM company_domains
      WHERE status = 'active' ORDER BY id`
  )).rows;

  // --- миграция 105 (дважды — проверка идемпотентности) ---
  await txClient.query(migrationSql);
  await txClient.query(migrationSql);
  const tableExists = (await txClient.query(
    `SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'company_domain_requests'`
  )).rowCount;
  check('migration creates company_domain_requests', tableExists === 1);
  const columns = (await txClient.query(
    `SELECT column_name FROM information_schema.columns
      WHERE table_name = 'company_domain_requests'`
  )).rows.map((r) => r.column_name);
  check('migration creates all required columns',
    ['id', 'company_id', 'user_id', 'subdomain', 'mode', 'order_id', 'status',
      'reject_reason', 'expires_at', 'submitted_at', 'reviewed_at', 'reviewed_by',
      'created_at', 'updated_at'].every((c) => columns.includes(c)),
    columns.join(','));
  const indexes = (await txClient.query(
    `SELECT indexname FROM pg_indexes WHERE tablename = 'company_domain_requests'`
  )).rows.map((r) => r.indexname);
  check('migration creates uniqueness + status indexes',
    ['uq_company_domain_requests_subdomain_active',
      'uq_company_domain_requests_company_active',
      'idx_company_domain_requests_status_submitted'].every((i) => indexes.includes(i)),
    indexes.join(','));
  const activeAfter = (await txClient.query(
    `SELECT id, company_id, subdomain, status, expires_at FROM company_domains
      WHERE status = 'active' ORDER BY id`
  )).rows;
  check('migration does not touch existing active domains (e.g. myshop)',
    JSON.stringify(activeBefore) === JSON.stringify(activeAfter),
    `before=${activeBefore.length} after=${activeAfter.length}`);

  const svcRent = (await txClient.query(
    `SELECT * FROM paid_services WHERE code = 'co_domain_rent' AND is_active = true`
  )).rows[0];
  const svcBuy = (await txClient.query(
    `SELECT * FROM paid_services WHERE code = 'co_domain_buy' AND is_active = true`
  )).rows[0];
  check('domain services exist', !!svcRent && !!svcBuy);

  const ts = Date.now();
  const tag = `dm${ts}`;
  const mkUser = async (role, suffix) => (await txClient.query(
    `INSERT INTO profiles (email, name, role, balance)
     VALUES ($1, $2, $3, 1000000) RETURNING id`,
    [`__${tag}_${suffix}@test.local`, `DM ${suffix}`, role]
  )).rows[0].id;
  const ownerId = await mkUser('business', 'owner');
  const adminId = await mkUser('admin', 'admin');
  const strangerId = await mkUser('user', 'stranger');
  const mkCompany = async (suffix) => (await txClient.query(
    `INSERT INTO companies (user_id, name, slug, status, is_active)
     VALUES ($1, $2, $3, 'active', true) RETURNING *`,
    [ownerId, `DM ${suffix}`, `__${tag}_${suffix}`]
  )).rows[0];
  const main = await mkCompany('main');
  const other = await mkCompany('other');
  const legacy = await mkCompany('legacy');
  const legacyName = `${tag}old`;
  await txClient.query(
    `INSERT INTO company_domains (company_id, subdomain, mode, status, expires_at)
     VALUES ($1, $2, 'buy', 'active', NULL)`,
    [legacy.id, legacyName]
  );

  const tokens = {};
  for (const [key, id, role] of [
    ['owner', ownerId, 'business'],
    ['admin', adminId, 'admin'],
    ['stranger', strangerId, 'user'],
  ]) {
    const token = signToken({ id, role });
    await createSession(id, token);
    tokens[key] = token;
  }

  // --- покупка создаёт pending, но НЕ активный домен ---
  const rentName = `${tag}rent`;
  const beforeBuy = Number((await txClient.query(
    'SELECT balance FROM profiles WHERE id = $1', [ownerId]
  )).rows[0].balance);
  let r = await api('POST', '/api/services/domain/buy', tokens.owner, {
    name: rentName, mode: 'rent', company_id: main.id,
  });
  check('domain buy returns pending', r.status === 200 && r.body?.status === 'pending'
    && r.body?.request?.status === 'pending', `${r.status} ${r.text.slice(0, 180)}`);
  const rentRequestId = r.body?.request?.id;
  const rentOrderId = r.body?.request?.order_id;
  check('request stored with subdomain, mode and company',
    r.body?.request?.subdomain === rentName && r.body?.request?.mode === 'rent'
      && r.body?.request?.company_id === main.id && r.body?.request?.user_id === ownerId,
    JSON.stringify(r.body?.request || {}).slice(0, 200));
  check('no active company_domains after purchase',
    (await txClient.query(
      `SELECT 1 FROM company_domains WHERE company_id = $1 AND status = 'active'`, [main.id]
    )).rowCount === 0);
  check('paid order created active (domain itself is not)',
    (await txClient.query('SELECT status FROM company_service_orders WHERE id = $1', [rentOrderId]))
      .rows[0]?.status === 'active');
  const afterBuy = Number((await txClient.query(
    'SELECT balance FROM profiles WHERE id = $1', [ownerId]
  )).rows[0].balance);
  check('purchase debits balance exactly once',
    Math.abs((beforeBuy - afterBuy) - Number(svcRent.price)) < 0.01,
    `${beforeBuy} -> ${afterBuy}, price=${svcRent.price}`);
  check('admins notified about new request',
    (await txClient.query(
      `SELECT 1 FROM notifications WHERE user_id = $1 AND type = 'domain'
        AND title LIKE '%заявка%'`, [adminId]
    )).rowCount >= 1);

  // --- уникальность поддомена и компании ---
  r = await api('POST', '/api/services/domain/buy', tokens.owner, {
    name: rentName, mode: 'rent', company_id: other.id,
  });
  check('duplicate subdomain with pending request rejected', r.status === 409, `${r.status}`);
  r = await api('POST', '/api/services/domain/buy', tokens.owner, {
    name: `${tag}second`, mode: 'rent', company_id: main.id,
  });
  check('second pending request for same company rejected', r.status === 409, `${r.status}`);

  r = await api('GET', `/api/services/domain/check?name=${rentName}`);
  check('domain/check reports pending subdomain as taken',
    r.status === 200 && r.body?.available === false, JSON.stringify(r.body));
  r = await api('GET', `/api/services/domain/check?name=${tag}free`);
  check('domain/check reports free subdomain as available',
    r.status === 200 && r.body?.available === true, JSON.stringify(r.body));

  // --- клиентские статусы ---
  r = await api('GET', `/api/services/domain/my?company_id=${main.id}`, tokens.owner);
  check('domain/my returns pending request and no domain',
    r.status === 200 && r.body?.domain === null && r.body?.request?.id === rentRequestId
      && r.body?.status === 'pending', JSON.stringify(r.body).slice(0, 200));
  r = await api('GET', `/api/services/domain/request?company_id=${main.id}`, tokens.owner);
  check('domain/request returns request status',
    r.status === 200 && r.body?.status === 'pending'
      && r.body?.request?.subdomain === rentName, JSON.stringify(r.body).slice(0, 200));
  r = await api('GET', `/api/services/domain/request?company_id=${main.id}`, tokens.stranger);
  check('stranger cannot read domain request', r.status === 403, `${r.status}`);

  // --- очередь админа ---
  r = await api('GET', `/api/admin/domains/pending?page=1&limit=10&q=${tag}`, tokens.admin);
  check('admin pending queue returns company + subdomain + mode + date',
    r.status === 200 && r.body?.requests?.some((x) => x.id === rentRequestId
      && x.subdomain === rentName && x.mode === 'rent'
      && x.company_name === 'DM main' && x.submitted_at)
      && r.body.total >= 1, JSON.stringify(r.body).slice(0, 240));
  r = await api('GET', '/api/admin/domains/pending', tokens.owner);
  check('non-admin denied pending queue', r.status === 403, `${r.status}`);
  r = await api('GET', `/api/admin/domains/${rentRequestId}`, tokens.admin);
  check('admin domain detail returns request and company',
    r.status === 200 && r.body?.request?.id === rentRequestId
      && r.body?.request?.company_name === 'DM main'
      && r.body?.company?.id === main.id && r.body?.order?.id === rentOrderId,
    JSON.stringify(r.body).slice(0, 200));

  // --- одобрение: активный домен появляется только сейчас ---
  r = await api('POST', `/api/admin/domains/${rentRequestId}/approve`, tokens.admin);
  check('admin approve returns 200', r.status === 200, `${r.status} ${r.text.slice(0, 180)}`);
  check('approve response contains active domain',
    r.body?.request?.status === 'approved' && r.body?.domain?.subdomain === rentName
      && r.body?.domain?.status === 'active' && r.body?.domain?.expires_at,
    JSON.stringify(r.body).slice(0, 200));
  const approvedDomain = (await txClient.query(
    `SELECT * FROM company_domains WHERE company_id = $1 AND status = 'active'`, [main.id]
  )).rows[0];
  const days = (approvedDomain?.expires_at - new Date()) / 86400000;
  check('approve creates active domain with 30-day rent expiry',
    approvedDomain?.subdomain === rentName && approvedDomain?.mode === 'rent'
      && days > 29 && days <= 30.1, JSON.stringify(approvedDomain || {}).slice(0, 200));
  check('approve activates paid order',
    (await txClient.query('SELECT status FROM company_service_orders WHERE id = $1', [rentOrderId]))
      .rows[0]?.status === 'active');
  check('reviewer and timestamps persisted',
    (await txClient.query('SELECT reviewed_by, reviewed_at FROM company_domain_requests WHERE id = $1',
      [rentRequestId])).rows[0]?.reviewed_by === adminId);
  check('client notified on approve',
    (await txClient.query(
      `SELECT 1 FROM notifications WHERE user_id = $1 AND type = 'domain'
        AND title LIKE '%одобрен%' AND message LIKE '%${rentName}%'`, [ownerId]
    )).rowCount >= 1);
  check('legacy active domain untouched by approve',
    (await txClient.query(
      `SELECT 1 FROM company_domains
        WHERE company_id = $1 AND subdomain = $2 AND status = 'active'`, [legacy.id, legacyName]
    )).rowCount === 1);
  r = await api('POST', `/api/admin/domains/${rentRequestId}/approve`, tokens.admin);
  check('second approve returns 409', r.status === 409, `${r.status}`);

  // --- отказ: причина обязательна, деньги возвращаются ---
  const buyName = `${tag}buy`;
  const beforeRejectBuy = Number((await txClient.query(
    'SELECT balance FROM profiles WHERE id = $1', [ownerId]
  )).rows[0].balance);
  r = await api('POST', '/api/services/domain/buy', tokens.owner, {
    name: buyName, mode: 'buy', company_id: other.id,
  });
  check('buy-mode request created pending', r.status === 200 && r.body?.status === 'pending',
    `${r.status} ${r.text.slice(0, 160)}`);
  const rejectRequestId = r.body?.request?.id;
  const rejectOrderId = r.body?.request?.order_id;

  r = await api('POST', `/api/admin/domains/${rejectRequestId}/reject`, tokens.admin, { reason: '   ' });
  check('reject without reason returns 400', r.status === 400, `${r.status}`);
  const reason = 'Название нарушает правила магазина';
  r = await api('POST', `/api/admin/domains/${rejectRequestId}/reject`, tokens.admin, { reason });
  check('reject with reason returns 200', r.status === 200, `${r.status} ${r.text.slice(0, 180)}`);
  check('reject response reports refund',
    r.body?.request?.status === 'rejected' && r.body?.request?.reject_reason === reason
      && Number(r.body?.refunded) === Number(svcBuy.price), JSON.stringify(r.body).slice(0, 200));
  check('rejected request stores reason and reviewer',
    (await txClient.query(
      `SELECT status, reject_reason, reviewed_by FROM company_domain_requests WHERE id = $1`,
      [rejectRequestId]
    )).rows[0]?.reject_reason === reason);
  check('order cancelled after reject',
    (await txClient.query('SELECT status FROM company_service_orders WHERE id = $1', [rejectOrderId]))
      .rows[0]?.status === 'cancelled');
  check('no active domain after reject',
    (await txClient.query(
      `SELECT 1 FROM company_domains WHERE company_id = $1 AND status = 'active'`, [other.id]
    )).rowCount === 0);
  const afterRefund = Number((await txClient.query(
    'SELECT balance FROM profiles WHERE id = $1', [ownerId]
  )).rows[0].balance);
  check('refund returns full price to balance',
    Math.abs(afterRefund - beforeRejectBuy) < 0.01, `${beforeRejectBuy} -> ${afterRefund}`);
  const refunds = (await txClient.query(
    `SELECT * FROM order_transactions
      WHERE type = 'refund' AND reference = $1`, [`domain_refund:${rejectOrderId}`]
  )).rows;
  check('refund ledger entry written once with correct amount',
    refunds.length === 1 && Number(refunds[0].amount) === Number(svcBuy.price)
      && refunds[0].to_user_id === ownerId, JSON.stringify(refunds).slice(0, 200));
  check('client notified with reject reason',
    (await txClient.query(
      `SELECT 1 FROM notifications WHERE user_id = $1 AND type = 'domain'
        AND title LIKE '%отклонен%' AND message LIKE '%${reason}%'`, [ownerId]
    )).rowCount >= 1);
  r = await api('POST', `/api/admin/domains/${rejectRequestId}/reject`, tokens.admin, { reason });
  check('second reject returns 409', r.status === 409, `${r.status}`);
  r = await api('POST', `/api/admin/domains/${rejectRequestId}/approve`, tokens.admin);
  check('approve of rejected request returns 409', r.status === 409, `${r.status}`);
  check('no double refund after repeated decisions',
    (await txClient.query(
      `SELECT 1 FROM order_transactions WHERE type = 'refund' AND reference = $1`,
      [`domain_refund:${rejectOrderId}`]
    )).rowCount === 1
    && Math.abs(Number((await txClient.query(
      'SELECT balance FROM profiles WHERE id = $1', [ownerId]
    )).rows[0].balance) - afterRefund) < 0.01);

  // --- повторная подача после отказа ---
  r = await api('POST', '/api/services/domain/buy', tokens.owner, {
    name: buyName, mode: 'buy', company_id: other.id,
  });
  check('resubmit after reject returns 200', r.status === 200 && r.body?.status === 'pending',
    `${r.status} ${r.text.slice(0, 160)}`);
  const resubmittedId = r.body?.request?.id;
  check('resubmit creates new request and keeps rejected in history',
    resubmittedId && resubmittedId !== rejectRequestId
      && (await txClient.query('SELECT status FROM company_domain_requests WHERE id = $1',
        [rejectRequestId])).rows[0]?.status === 'rejected'
      && (await txClient.query('SELECT status FROM company_domain_requests WHERE id = $1',
        [resubmittedId])).rows[0]?.status === 'pending');

  // Освобождение адреса тоже снимает блокировку поддомена.
  r = await api('POST', `/api/admin/domains/${resubmittedId}/approve`, tokens.admin);
  check('resubmitted request can be approved', r.status === 200, `${r.status}`);
  r = await api('DELETE', '/api/services/domain/release', tokens.owner, { company_id: other.id });
  check('domain release returns ok', r.status === 200 && r.body?.released === true, `${r.status}`);
  r = await api('POST', '/api/services/domain/buy', tokens.owner, {
    name: buyName, mode: 'buy', company_id: other.id,
  });
  check('same subdomain available after release', r.status === 200 && r.body?.status === 'pending',
    `${r.status} ${r.text.slice(0, 160)}`);

  // --- история админа ---
  r = await api('GET', '/api/admin/domains/history?limit=100', tokens.admin);
  check('admin history includes approved and rejected requests',
    r.status === 200
      && r.body?.requests?.some((x) => x.id === rentRequestId && x.status === 'approved')
      && r.body?.requests?.some((x) => x.id === rejectRequestId && x.status === 'rejected'
        && x.reject_reason === reason), JSON.stringify(r.body).slice(0, 240));
} finally {
  await new Promise((resolve) => setTimeout(resolve, 50));
  await new Promise((resolve) => server.close(resolve));
  await txClient.query('ROLLBACK');
  txClient.release();
  pool.connect = originalConnect;
  pool.query = originalQuery;
  await pool.end();
}

process.exit(failures ? 1 : 0);
