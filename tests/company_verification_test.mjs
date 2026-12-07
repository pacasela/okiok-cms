// Реальная верификация компаний: заявка -> очередь админа -> approve/reject,
// повторная подача, отсутствие «бейджа за деньги».
//
// ВСЁ внутри одной транзакции: миграция 103 применяется в BEGIN и откатывается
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
import {
  validateVerificationRequest,
  canSubmitVerificationRequest,
  serializePublicCompanyVerification,
} from '../server/routes/companies.js';
import {
  parseVerificationPagination,
  normalizeRejectReason,
} from '../server/routes/admin.js';
import {
  resetExpiredCompanyServiceFlags,
  serializeServiceCompanyVerification,
} from '../server/routes/userServices.js';
import companiesRouter from '../server/routes/companies.js';
import adminRouter from '../server/routes/admin.js';
import userServicesRouter from '../server/routes/userServices.js';
import paidServicesRouter from '../server/routes/paidServices.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationSql = fs.readFileSync(
  path.join(here, '..', 'db', 'migrations', '103_company_verification.sql'),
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
app.use('/api/companies', companiesRouter);
app.use('/api/admin', adminRouter);
app.use('/api/services', userServicesRouter);
app.use('/api/paid-services', paidServicesRouter);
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
  // запроса, чтобы все они попали в нашу транзакцию и не гонялись с pg.
  await new Promise((resolve) => setTimeout(resolve, 60));
  return { status: res.status, body: parsed, text };
}

try {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;

  const ts = Date.now();
  const tag = `cv${ts}`;

  // --- данные до миграции: проверяем нормализацию исторического флага ---
  const mkUser = async (role, suffix) => (await txClient.query(
    `INSERT INTO profiles (email, name, role, balance)
     VALUES ($1, $2, $3, 1000000) RETURNING id`,
    [`__${tag}_${suffix}@test.local`, `CV ${suffix}`, role]
  )).rows[0].id;
  const ownerId = await mkUser('business', 'owner');
  const moderatorId = await mkUser('user', 'moderator');
  const strangerId = await mkUser('user', 'stranger');
  const adminId = await mkUser('admin', 'admin');

  const mkCompany = async (userId, suffix, extra = {}) => (await txClient.query(
    `INSERT INTO companies (user_id, name, slug, status, is_active, is_verified)
     VALUES ($1, $2, $3, 'active', true, $4) RETURNING *`,
    [userId, `CV ${suffix}`, `__${tag}_${suffix}`, extra.isVerified === true]
  )).rows[0];

  const legacy = await mkCompany(ownerId, 'legacy', { isVerified: true });

  // --- миграция 103 внутри транзакции ---
  await txClient.query(migrationSql);
  const tableExists = (await txClient.query(
    `SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'company_verification_requests'`
  )).rowCount;
  const columns = (await txClient.query(
    `SELECT column_name FROM information_schema.columns WHERE table_name = 'companies'`
  )).rows.map((r) => r.column_name);
  check('migration creates company_verification_requests', tableExists === 1);
  check('migration adds company verification columns',
    ['verification_status', 'verified_at', 'verified_by'].every((c) => columns.includes(c)));
  check('migration adds fast-track column to orders',
    (await txClient.query(
      `SELECT 1 FROM information_schema.columns
        WHERE table_name = 'company_service_orders' AND column_name = 'verification_fast_track'`
    )).rowCount === 1);
  const legacyAfter = (await txClient.query(
    'SELECT is_verified, verification_status FROM companies WHERE id = $1', [legacy.id]
  )).rows[0];
  check('migration resets paid flag without approved request',
    legacyAfter.is_verified === false && legacyAfter.verification_status === 'none',
    JSON.stringify(legacyAfter));

  // --- тестовые компании и сессии ---
  const main = await mkCompany(ownerId, 'main');
  const modCompany = await mkCompany(ownerId, 'modcompany');
  await txClient.query(
    `INSERT INTO company_members (company_id, user_id, role) VALUES ($1, $2, 'moderator')`,
    [modCompany.id, moderatorId]
  );

  const tokens = {};
  for (const [key, id, role] of [
    ['owner', ownerId, 'business'],
    ['moderator', moderatorId, 'user'],
    ['stranger', strangerId, 'user'],
    ['admin', adminId, 'admin'],
  ]) {
    const token = signToken({ id, role });
    await createSession(id, token);
    tokens[key] = token;
  }

  const validBody = {
    inn: '7707083893',
    ogrn: '1027700132195',
    kpp: '770701001',
    legal_address: 'Москва, ул. Тестовая, 1',
    website: 'https://example.ru',
    contact_person: 'Иван Иванов',
    documents: ['https://example.ru/docs/scan.pdf'],
  };

  // --- чистая валидация ---
  check('validation: valid payload passes', !validateVerificationRequest(validBody).error);
  check('validation: INN 10/12 digits',
    /ИНН/.test(validateVerificationRequest({ ...validBody, inn: '123' }).error || ''));
  check('validation: OGRN 13/15 digits',
    /ОГРН/.test(validateVerificationRequest({ ...validBody, ogrn: '12345' }).error || ''));
  check('validation: KPP 9 digits',
    /КПП/.test(validateVerificationRequest({ ...validBody, kpp: 'abc' }).error || ''));
  check('validation: required legal address',
    /адрес/i.test(validateVerificationRequest({ ...validBody, legal_address: '  ' }).error || ''));
  check('validation: documents required',
    /документ/i.test(validateVerificationRequest({ ...validBody, documents: [] }).error || ''));
  check('validation: reject reason normalized',
    normalizeRejectReason('  причина  ') === 'причина' && normalizeRejectReason('   ') === null);
  const pg = parseVerificationPagination({ page: '3', limit: '500' });
  check('pagination clamps limit', pg.page === 3 && pg.limit === 100 && pg.offset === 200);

  // --- права ---
  check('rights: owner (user_id) can submit',
    await canSubmitVerificationRequest(main, ownerId, false, txClient) === true);
  check('rights: moderator can submit',
    await canSubmitVerificationRequest(modCompany, moderatorId, false, txClient) === true);
  check('rights: stranger denied',
    await canSubmitVerificationRequest(main, strangerId, false, txClient) === false);
  check('rights: admin can submit',
    await canSubmitVerificationRequest(main, adminId, true, txClient) === true);

  // --- подача заявки владельцем ---
  let r = await api('POST', `/api/companies/${main.id}/verification/request`, tokens.owner, validBody);
  check('submit by owner returns 201', r.status === 201, `${r.status} ${r.text.slice(0, 160)}`);
  const firstRequestId = r.body?.request?.id;
  const firstRequest = (await txClient.query(
    'SELECT * FROM company_verification_requests WHERE id = $1', [firstRequestId]
  )).rows[0];
  check('request stored as pending with rekvizity',
    firstRequest?.status === 'pending' && firstRequest?.inn === validBody.inn
      && firstRequest?.ogrn === validBody.ogrn && firstRequest?.user_id === ownerId,
    JSON.stringify({ status: firstRequest?.status, inn: firstRequest?.inn }));
  let current = (await txClient.query(
    'SELECT verification_status, is_verified FROM companies WHERE id = $1', [main.id]
  )).rows[0];
  check('company becomes pending and unverified',
    current.verification_status === 'pending' && current.is_verified === false,
    JSON.stringify(current));

  // Повторная подача пока pending запрещена.
  r = await api('POST', `/api/companies/${main.id}/verification/request`, tokens.owner, validBody);
  check('duplicate pending request returns 409', r.status === 409, `${r.status}`);
  r = await api('POST', `/api/companies/${main.id}/verification/request`, tokens.stranger, validBody);
  check('stranger cannot submit request', r.status === 403, `${r.status}`);
  r = await api('POST', `/api/companies/${main.id}/verification/request`, tokens.owner,
    { ...validBody, inn: '111' });
  check('invalid submit returns 400', r.status === 400, `${r.status}`);

  // --- публичный статус vs детали владельцу ---
  r = await api('GET', `/api/companies/${main.id}/verification`);
  check('public status endpoint hides request details',
    r.status === 200 && r.body?.verification_status === 'pending'
      && r.body?.is_verified === false && r.body?.request === undefined
      && r.body?.inn === undefined, JSON.stringify(r.body));
  r = await api('GET', `/api/companies/${main.id}/verification`, tokens.owner);
  check('owner sees full request',
    r.status === 200 && r.body?.request?.inn === validBody.inn, JSON.stringify(r.body).slice(0, 160));

  // --- заявка от модератора компании (вторая компания) ---
  r = await api('POST', `/api/companies/${modCompany.id}/verification/request`,
    tokens.moderator, validBody);
  check('submit by moderator returns 201', r.status === 201, `${r.status} ${r.text.slice(0, 120)}`);
  const modRequestId = r.body?.request?.id;
  check('moderator request has submitter id',
    (await txClient.query('SELECT user_id FROM company_verification_requests WHERE id = $1',
      [modRequestId])).rows[0]?.user_id === moderatorId);

  // --- очередь админа ---
  r = await api('GET', '/api/admin/companies/verification/pending?page=1&limit=10', tokens.admin);
  check('admin pending queue returns company + request data',
    r.status === 200 && r.body?.requests?.some((x) => x.company_id === main.id
      && x.company_name === 'CV main' && x.inn === validBody.inn)
    && r.body.total >= 2, JSON.stringify(r.body).slice(0, 200));
  r = await api('GET', '/api/admin/companies/verification/pending', tokens.owner);
  check('non-admin denied pending queue', r.status === 403, `${r.status}`);

  r = await api('GET', `/api/admin/companies/verification/${main.id}`, tokens.admin);
  check('admin detail endpoint returns company and requests',
    r.status === 200 && r.body?.company?.id === main.id && r.body?.requests?.length >= 1,
    JSON.stringify(r.body).slice(0, 160));

  // --- одобрение админом ---
  r = await api('POST', `/api/admin/companies/verification/${main.id}/approve`, tokens.admin);
  check('admin approve returns 200', r.status === 200, `${r.status} ${r.text.slice(0, 160)}`);
  check('approve response has approved request and verified company',
    r.body?.request?.status === 'approved'
      && r.body?.company?.verification_status === 'approved'
      && r.body?.company?.is_verified === true);
  const approvedRow = (await txClient.query(
    `SELECT r.status, r.reviewed_by, r.reviewed_at,
            c.verification_status, c.is_verified, c.verified_at, c.verified_by
       FROM company_verification_requests r
       JOIN companies c ON c.id = r.company_id WHERE r.id = $1`, [firstRequestId]
  )).rows[0];
  check('approve persists reviewer and timestamps',
    approvedRow?.status === 'approved' && approvedRow.reviewed_by === adminId
      && approvedRow.reviewed_at && approvedRow.verification_status === 'approved'
      && approvedRow.is_verified === true && approvedRow.verified_at
      && approvedRow.verified_by === adminId, JSON.stringify(approvedRow));
  const notifCount = (await txClient.query(
    `SELECT count(*)::int AS n FROM notifications
      WHERE user_id = $1 AND type = 'verification' AND title LIKE '%прошла проверку%'`, [ownerId]
  )).rows[0].n;
  check('owner notified on approve', notifCount >= 1, `count=${notifCount}`);

  r = await api('POST', `/api/admin/companies/verification/${main.id}/approve`, tokens.admin);
  check('second approve returns 409', r.status === 409, `${r.status}`);
  r = await api('POST', `/api/companies/${main.id}/verification/request`, tokens.owner, validBody);
  check('cannot resubmit after approved (409)', r.status === 409, `${r.status}`);
  r = await api('GET', `/api/companies/${main.id}/verification`);
  check('public status is verified after approve',
    r.body?.is_verified === true && r.body?.verification_status === 'approved');

  // --- публичная сериализация не доверяет старой колонке ---
  check('serializer: stale true flag hidden',
    serializePublicCompanyVerification({ verification_status: 'none', is_verified: true }).is_verified === false);
  check('serializer: approved flag shown',
    serializePublicCompanyVerification({ verification_status: 'approved', is_verified: false }).is_verified === true);
  check('serializer (services) respects verification_status',
    serializeServiceCompanyVerification({ verification_status: 'rejected', is_verified: true }).is_verified === false);
  const stale = await mkCompany(ownerId, 'stale', { isVerified: true });
  r = await api('GET', '/api/companies?sort=created_at&limit=50');
  const stalePublic = r.body?.companies?.find((c) => c.id === stale.id);
  check('public /companies hides unverified badge',
    r.status === 200 && stalePublic && stalePublic.is_verified === false,
    JSON.stringify(stalePublic || {}).slice(0, 120));
  r = await api('GET', `/api/companies/__${tag}_stale`);
  check('public /companies/:slug hides unverified badge',
    r.status === 200 && r.body?.company?.is_verified === false, `${r.status}`);

  // --- отклонение с причиной и повторная подача ---
  r = await api('POST', `/api/admin/companies/verification/${modCompany.id}/reject`,
    tokens.admin, { reason: '   ' });
  check('reject without reason returns 400', r.status === 400, `${r.status}`);
  const reason = 'Документы не читаются, приложите копию';
  r = await api('POST', `/api/admin/companies/verification/${modCompany.id}/reject`,
    tokens.admin, { reason });
  check('admin reject returns 200', r.status === 200, `${r.status} ${r.text.slice(0, 160)}`);
  check('reject stores reason and clears company verification',
    r.body?.request?.status === 'rejected' && r.body?.request?.reject_reason === reason
      && r.body?.company?.verification_status === 'rejected'
      && r.body?.company?.is_verified === false,
    JSON.stringify(r.body).slice(0, 200));
  const rejectedNotification = (await txClient.query(
    `SELECT message FROM notifications
      WHERE user_id = $1 AND type = 'verification' AND title LIKE '%не прошла%' ORDER BY created_at DESC LIMIT 1`,
    [moderatorId]
  )).rows[0];
  check('submitter notified with reject reason',
    rejectedNotification?.message?.includes(reason), rejectedNotification?.message || 'no notification');

  r = await api('POST', `/api/companies/${modCompany.id}/verification/request`,
    tokens.owner, { ...validBody, inn: '1234567890' });
  check('resubmit after reject returns 201', r.status === 201, `${r.status} ${r.text.slice(0, 120)}`);
  const secondRequestId = r.body?.request?.id;
  check('resubmit creates new request, keeps rejected one in history',
    secondRequestId && secondRequestId !== modRequestId
      && (await txClient.query(
        `SELECT status FROM company_verification_requests WHERE id = $1`, [modRequestId]
      )).rows[0]?.status === 'rejected'
      && (await txClient.query(
        `SELECT status FROM company_verification_requests WHERE id = $1`, [secondRequestId]
      )).rows[0]?.status === 'pending');
  current = (await txClient.query(
    'SELECT verification_status, is_verified FROM companies WHERE id = $1', [modCompany.id]
  )).rows[0];
  check('resubmitted company is pending again',
    current.verification_status === 'pending' && current.is_verified === false,
    JSON.stringify(current));

  r = await api('GET', '/api/admin/companies/verification/history?limit=100', tokens.admin);
  check('admin history includes approved and rejected requests',
    r.status === 200
      && r.body?.requests?.some((x) => x.id === firstRequestId && x.status === 'approved')
      && r.body?.requests?.some((x) => x.id === modRequestId && x.status === 'rejected'
        && x.reject_reason === reason),
    JSON.stringify(r.body).slice(0, 200));

  // --- покупка co_verified НЕ даёт бейдж ---
  const paidSvc = (await txClient.query(
    `SELECT * FROM paid_services WHERE code = 'co_verified' AND is_active = true LIMIT 1`
  )).rows[0];
  check('co_verified service exists for purchase test', !!paidSvc);
  const paidA = await mkCompany(ownerId, 'paida');
  r = await api('POST', '/api/services/buy-company', tokens.owner,
    { service_id: paidSvc.id, company_id: paidA.id });
  check('buy-company co_verified succeeds', r.status === 200 || r.status === 201,
    `${r.status} ${r.text.slice(0, 160)}`);
  check('buy-company marks fast-track, does not verify',
    r.body?.order?.verification_fast_track === true);
  current = (await txClient.query(
    'SELECT verification_status, is_verified FROM companies WHERE id = $1', [paidA.id]
  )).rows[0];
  check('buy-company leaves company unverified',
    current.verification_status === 'none' && current.is_verified === false,
    JSON.stringify(current));

  const paidB = await mkCompany(ownerId, 'paidb');
  r = await api('POST', `/api/paid-services/${paidSvc.id}/order`, tokens.owner,
    { company_id: paidB.id });
  check('paid-services/:id/order co_verified returns 201', r.status === 201,
    `${r.status} ${r.text.slice(0, 160)}`);
  check('paid-services order marks fast-track',
    r.body?.order?.verification_fast_track === true);
  current = (await txClient.query(
    'SELECT verification_status, is_verified FROM companies WHERE id = $1', [paidB.id]
  )).rows[0];
  check('paid-services order leaves company unverified',
    current.verification_status === 'none' && current.is_verified === false,
    JSON.stringify(current));

  // --- просроченная платная услуга не сбрасывает реальную проверку ---
  const staleOrder = async (companyId) => txClient.query(
    `INSERT INTO company_service_orders
       (company_id, service_id, profile_id, status, price, starts_at, expires_at, verification_fast_track)
     VALUES ($1, $2, $3, 'expired', 0, now() - interval '10 days',
             now() - interval '1 day', true)`,
    [companyId, paidSvc.id, ownerId]
  );
  await staleOrder(main.id);
  await resetExpiredCompanyServiceFlags(txClient);
  current = (await txClient.query(
    'SELECT verification_status, is_verified FROM companies WHERE id = $1', [main.id]
  )).rows[0];
  check('resetExpiredCompanyServiceFlags keeps admin verification',
    current.verification_status === 'approved' && current.is_verified === true,
    JSON.stringify(current));

  const stalePaid = await mkCompany(ownerId, 'stalepaid', { isVerified: true });
  await staleOrder(stalePaid.id);
  await resetExpiredCompanyServiceFlags(txClient);
  current = (await txClient.query(
    'SELECT verification_status, is_verified FROM companies WHERE id = $1', [stalePaid.id]
  )).rows[0];
  check('resetExpiredCompanyServiceFlags clears stale paid flag',
    current.is_verified === false && current.verification_status === 'none',
    JSON.stringify(current));

  // Общий админский PATCH больше не может выдать бейдж.
  r = await api('PATCH', `/api/admin/companies/${stalePaid.id}`, tokens.admin, { is_verified: true });
  check('admin PATCH cannot grant badge without approve',
    r.status === 200 && r.body?.company?.is_verified === false,
    JSON.stringify(r.body?.company || {}).slice(0, 120));

  // Триггер БД: is_verified не может разойтись с verification_status.
  await txClient.query(
    `UPDATE companies SET is_verified = true WHERE id = $1`, [stalePaid.id]
  );
  check('DB trigger enforces verification_status source of truth',
    (await txClient.query('SELECT is_verified FROM companies WHERE id = $1', [stalePaid.id]))
      .rows[0]?.is_verified === false);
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
