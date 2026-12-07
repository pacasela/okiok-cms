import crypto from 'crypto';
import https from 'https';
import pool from './db.js';
import { badRequest } from './errors.js';
import { createNotification } from './notifications.js';
import { round2 } from './fees.js';

/**
 * Payment provider adapters.
 *
 * Only the 5 allowed providers are supported. Real SDK integration points are
 * clearly marked below. Because API keys are not provided, every provider runs
 * in TEST mode by default: a top-up creates a 'pending' payment_transaction and
 * immediately "pays" it (simulating the webhook), crediting the balance.
 *
 * When you obtain real credentials for a provider, replace the
 * `createPaymentLink` implementation for that code with the official SDK call.
 * The webhook signature checks are marked with `WEBHOOK_SIGNATURE_CHECK` — you
 * must plug in the provider's signature verification there.
 */

// ─── T-Bank Token ───────────────────────────────────────────────────────────
// Token = SHA256( concat( sorted values of { key:value } pairs + password ) )
//
// Вложенные скаляры (например object.id) тоже включаются в набор подписываемых
// полей. Раньше они молча пропускались, поэтому идентификатор платежа во
// вложенном объекте можно было подменить, не сломав Token, и направить вебхук
// на чужую транзакцию. Для обычных запросов Init и уведомлений без вложенных
// объектов поведение не меняется.
function collectSignablePairs(params, prefix = '') {
  const pairs = [];
  for (const [k, v] of Object.entries(params || {})) {
    // Сам Token — результат подписи, в исходный набор он не входит: иначе
    // проверка вебхука (где Token приходит в теле) никогда не сходилась бы.
    if (k === 'Token' || k === 'token') continue;
    if (v === undefined || v === null) continue;
    if (typeof v === 'object') {
      for (const nested of collectSignablePairs(v, `${prefix}${k}.`)) pairs.push(nested);
      continue;
    }
    pairs.push({ [`${prefix}${k}`]: String(v) });
  }
  return pairs;
}

function generateTbankToken(params, password) {
  // 1. Collect every scalar (root + nested) as { key: String(value) } pairs.
  const pairs = collectSignablePairs(params);
  // 2. Add password
  pairs.push({ Password: password });
  // 3. Sort alphabetically by key
  pairs.sort((a, b) => Object.keys(a)[0].localeCompare(Object.keys(b)[0]));
  // 4. Concatenate only values
  const concatenated = pairs.map(p => Object.values(p)[0]).join('');
  // 5. SHA-256
  return crypto.createHash('sha256').update(concatenated, 'utf8').digest('hex');
}

// Продукт принимает оплату ТОЛЬКО через Т-Банк. Остальные провайдеры
// (ЮMoney, ЮKassa, Robokassa, Lava) удалены: их вебхуки больше не принимаются,
// ссылки на оплату не создаются. Строки в payment_providers остаются в БД
// (история старых транзакций), но маршруты их не используют.
const PROVIDER_CODES = new Set(['tbank']);

/**
 * Test-mode settlement (crediting balance without a real payment) is a
 * privilege that must be EXPLICITLY granted. Fail-closed:
 *
 *   allowed = NODE_ENV !== 'production' AND ALLOW_TEST_PAYMENTS === 'true'
 *
 * The flag MUST NOT exist on a production box at all. It is never used to
 * skip signature/config checks — it only enables the explicit test provider
 * mode. With NODE_ENV=production (or with the flag absent) test mode is off.
 */
export function testPaymentsAllowed() {
  return process.env.NODE_ENV !== 'production' && process.env.ALLOW_TEST_PAYMENTS === 'true';
}

/** Timing-safe string comparison (both sides utf8). */
function timingSafeEqualStr(a, b) {
  const ab = Buffer.from(String(a), 'utf8');
  const bb = Buffer.from(String(b), 'utf8');
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

/** Fetch a provider by id, checking it's one of the allowed 5. */
export async function getProviderById(id) {
  const { rows } = await pool.query(`SELECT * FROM payment_providers WHERE id = $1`, [id]);
  return rows[0] || null;
}

export async function getProviderByCode(code) {
  if (!PROVIDER_CODES.has(code)) return null;
  const { rows } = await pool.query(`SELECT * FROM payment_providers WHERE code = $1`, [code]);
  return rows[0] || null;
}

// Best-effort cleanup: a transaction left 'pending' after a failed Init call
// must not hang around as an orphan. Never touch an already settled row.
async function markPaymentFailed(paymentId) {
  try {
    await pool.query(
      `UPDATE payment_transactions SET status='failed'
       WHERE id = $1 AND status = 'pending'`,
      [paymentId]
    );
  } catch (err) {
    // Do not mask the original provider error because of a cleanup failure.
    console.error('[payments] failed to mark transaction as failed:', err.message);
  }
}

/**
 * Initiate a top-up.
 * - Preflights provider config BEFORE creating any DB row, so a misconfigured
 *   terminal cannot leave orphaned 'pending' transactions.
 * - Creates a pending payment_transaction. If Init/settlement later fails, the
 *   row is explicitly marked 'failed'.
 * - Test mode (instant credit) requires an explicit non-production flag.
 */
export async function initiateTopUp({ userId, providerCode, amount, currency = 'RUB' }) {
  const provider = await getProviderByCode(providerCode);
  if (!provider) throw badRequest('Платёжная система не поддерживается');
  if (!provider.enabled) throw badRequest('Платёжная система неактивна');

  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt <= 0) throw badRequest('Некорректная сумма');
  if (amt > 9999999) throw badRequest('Слишком большая сумма');

  const cfg = provider.config || {};

  // --- Preflight: no INSERT until we know the provider can actually be used. ---
  if (provider.test_mode) {
    if (!testPaymentsAllowed()) {
      throw badRequest('Тестовый режим оплаты отключён. Обратитесь к администратору.');
    }
  } else if (!cfg.terminal_key || !cfg.password) {
    throw badRequest('Т-Банк: не заданы terminal_key или password');
  }

  const tx = await pool.query(
    `INSERT INTO payment_transactions (user_id, provider_id, amount, currency, status)
     VALUES ($1, $2, $3, $4, 'pending') RETURNING *`,
    [userId, provider.id, amt, currency]
  );
  const payment = tx.rows[0];

  // --- TEST MODE: emulate an instant successful payment (webhook). ---
  if (provider.test_mode) {
    try {
      const paid = await settlePayment(payment.id);
      return {
        payment: paid,
        test_mode: true,
        payment_url: null,
        note: 'Тестовый режим: средства зачислены сразу после пополнения.',
      };
    } catch (err) {
      await markPaymentFailed(payment.id);
      throw err;
    }
  }

  // --- REAL MODE: integration point. ---
  let result;
  try {
    result = await createPaymentLink(provider, payment);
  } catch (err) {
    await markPaymentFailed(payment.id);
    throw err;
  }
  if (typeof result === 'string') {
    return { payment, test_mode: false, payment_url: result, payment_id: String(payment.id), terminal_key: null, note: null };
  }
  return { payment, test_mode: false, payment_url: result.paymentUrl, payment_id: String(payment.id), terminal_key: result.terminalKey, note: null };
}

/**
 * Atomically move a transaction from `expectedStatus` (pending by default) to
 * 'paid' and credit the balance. Called from the real webhook or test mode.
 *
 * A failed, cancelled or already paid transaction is NEVER credited: the
 * conditional UPDATE returns 0 rows and we commit without side effects. This
 * also makes concurrent/repeated webhooks idempotent.
 */
export async function settlePayment(paymentId, expectedStatus = 'pending') {
  const txc = await pool.connect();
  let settledUserId = null;
  try {
    await txc.query('BEGIN');
    // Lock the row first so two concurrent notifications cannot both read the
    // same pre-state. The state change itself is checked by the UPDATE below.
    const locked = await txc.query(
      `SELECT id FROM payment_transactions WHERE id = $1 FOR UPDATE`,
      [paymentId]
    );
    if (locked.rowCount === 0) throw badRequest('Платёж не найден');

    const claimed = await txc.query(
      `UPDATE payment_transactions SET status='paid', paid_at=now()
       WHERE id = $1 AND status = $2
         AND provider_id IS NOT NULL
         AND (type IS NULL OR type IN ('', 'topup'))
       RETURNING id, user_id, amount`,
      [paymentId, expectedStatus]
    );

    // Credit only the single row we actually transitioned to 'paid'.
    if (claimed.rowCount === 1) {
      const p = claimed.rows[0];
      settledUserId = p.user_id;
      await txc.query(
        `UPDATE profiles SET balance = balance + $1 WHERE id = $2`,
        [p.amount, p.user_id]
      );
      await txc.query(
        `INSERT INTO order_transactions (order_id, type, amount, to_user_id, status, reference, comment)
         VALUES (NULL, 'topup', $1, $2, 'completed', $3, 'Пополнение баланса')`,
        [p.amount, p.user_id, p.id]
      );
    }
    // NOTE: do NOT `return` from inside try — COMMIT/ROLLBACK and
    // txc.release() in finally must always run, even for a no-op.
    await txc.query('COMMIT');
  } catch (e) {
    try {
      await txc.query('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw e;
  } finally {
    txc.release();
  }

  // Only notify when this call actually credited money.
  if (settledUserId) {
    await createNotification({
      userId: settledUserId,
      type: 'payment',
      title: 'Баланс пополнен',
      message: 'Средства зачислены на ваш баланс',
      link: '/wallet',
    });
  }
  return (await pool.query(`SELECT * FROM payment_transactions WHERE id = $1`, [paymentId])).rows[0];
}

/**
 * Отзыв/возврат уже зачисленного платежа.
 *
 * REVERSED/REFUND приходит после CONFIRMED — деньги уже на балансе. Раньше
 * такой webhook ничего не делал (строка уже `paid`), поэтому деньги оставались
 * у пользователя. Здесь делается компенсирующая проводка в той же транзакции:
 * статус → refunded, баланс уменьшается, пишется уникальная сторно-запись.
 */
export async function refundPayment(paymentId) {
  const txc = await pool.connect();
  let refundedUserId = null;
  try {
    await txc.query('BEGIN');
    const locked = await txc.query(
      `SELECT id FROM payment_transactions WHERE id = $1 FOR UPDATE`,
      [paymentId]
    );
    if (locked.rowCount === 0) throw badRequest('Платёж не найден');

    // Повторный REVERSED не должен списывать деньги дважды.
    const already = await txc.query(
      `SELECT 1 FROM order_transactions
        WHERE type = 'refund' AND reference = $1 LIMIT 1`,
      [`refund:${paymentId}`]
    );
    if (already.rowCount > 0) {
      await txc.query('COMMIT');
      return null;
    }

    const claimed = await txc.query(
      `UPDATE payment_transactions SET status = 'refunded', refunded_at = now()
       WHERE id = $1 AND status = 'paid'
       RETURNING id, user_id, amount`,
      [paymentId]
    );
    if (claimed.rowCount === 1) {
      const p = claimed.rows[0];
      refundedUserId = p.user_id;
      // Не уходим в минус: если деньги уже потрачены, возврат не применяется,
      // а webhook вернёт ошибку и платёжная система повторит его позже.
      const debited = await txc.query(
        `UPDATE profiles SET balance = balance - $1
          WHERE id = $2 AND balance >= $1`,
        [p.amount, p.user_id]
      );
      if (debited.rowCount === 0) {
        await txc.query('ROLLBACK');
        throw badRequest('Недостаточно средств для возврата платежа');
      }
      await txc.query(
        `INSERT INTO order_transactions (order_id, type, amount, to_user_id, status, reference, comment)
         VALUES (NULL, 'refund', $1, $2, 'completed', $3, 'Возврат по отзыву платежа')`,
        [p.amount, p.user_id, `refund:${paymentId}`]
      );
    }
    await txc.query('COMMIT');
  } catch (e) {
    try { await txc.query('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  } finally {
    txc.release();
  }
  if (refundedUserId) {
    await createNotification({
      userId: refundedUserId,
      type: 'payment',
      title: 'Платёж возвращён',
      message: 'Средства возвращены платёжной системой',
      link: '/wallet',
    }).catch(() => {});
  }
  return (await pool.query(`SELECT * FROM payment_transactions WHERE id = $1`, [paymentId])).rows[0];
}

/**
 * Webhook handler (T-Bank only).
 * `rawBody` is the parsed body (kept for compatibility); `rawBytes` is the
 * untouched request body saved by app.js and is preferred for signature
 * verification so whitespace/key order cannot change the signed payload.
 */
export async function handleWebhook(providerCode, rawBody, headers, rawBytes) {
  const provider = await getProviderByCode(providerCode);
  if (!provider) throw badRequest('Unknown provider');

  let parsed;
  if (rawBytes !== undefined && rawBytes !== null) {
    try {
      parsed = JSON.parse(Buffer.isBuffer(rawBytes) ? rawBytes.toString('utf8') : String(rawBytes));
    } catch {
      throw badRequest('Некорректный JSON уведомления');
    }
  } else {
    try {
      parsed = rawBody && typeof rawBody === 'object' ? rawBody : JSON.parse(rawBody || '{}');
    } catch {
      throw badRequest('Некорректный JSON уведомления');
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw badRequest('Некорректное уведомление');
  }

  // ─── T-Bank webhook signature verification ────────────────────────────────
  // Never bypass this with a test-payment flag: without the configured
  // password ANY caller could forge a "paid" notification and credit money.
  if (providerCode === 'tbank') {
    const cfg = provider.config || {};
    const password = cfg.password;
    if (!password) {
      throw badRequest('T-Bank: не задан password для проверки подписи');
    }
    const providedToken = parsed.Token ?? parsed.token;
    if (!providedToken) {
      throw badRequest('T-Bank: отсутствует подпись уведомления');
    }
    const expected = generateTbankToken(parsed, password);
    if (!timingSafeEqualStr(providedToken, expected)) {
      console.log('[tbank-webhook] token mismatch');
      throw badRequest('T-Bank: неверная подпись уведомления');
    }
  }

  // Прочие платёжные системы не поддерживаются (PROVIDER_CODES = только
  // tbank), поэтому их вебхуки отсекаются ещё на getProviderByCode выше.

  // T-Bank sends PaymentId and OrderId (our UUID without dashes)
  const externalId = parsed.external_id || parsed.PaymentId || parsed.object?.id || parsed.invoiceId || parsed.payment?.id || null;
  const orderId = parsed.OrderId || null;

  let pay;
  // First try by external_id (T-Bank PaymentId)
  if (externalId) {
    pay = await pool.query(
      `SELECT * FROM payment_transactions WHERE external_id = $1`,
      [String(externalId)]
    );
  }
  // Fallback: search by OrderId (UUID without dashes → insert dashes)
  if ((!pay || pay.rowCount === 0) && orderId) {
    // 32-char hex UUID without dashes: 8-4-4-4-12. Проверяем формат до
    // подстановки: мусорный OrderId иначе ронял запрос с 22P02/500.
    const withDashes = String(orderId).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(withDashes)) {
      throw badRequest('Платёж не найден');
    }
    pay = await pool.query(
      `SELECT * FROM payment_transactions WHERE id = $1::uuid`,
      [withDashes]
    );
  }
  if (!pay || pay.rowCount === 0) {
    console.log('[webhook] payment not found. externalId:', externalId, 'orderId:', orderId);
    throw badRequest('Платёж не найден');
  }
  const p = pay.rows[0];

  // A webhook from one provider must never settle another provider's payment.
  if (p.provider_id !== provider.id) {
    console.log(`[webhook/${providerCode}] provider mismatch: tx belongs to provider ${p.provider_id}`);
    throw badRequest('Платёж принадлежит другому провайдеру');
  }

  // Verify payment amount matches.
  // T-Bank sends Amount in kopecks. Payment is accepted ONLY when the payload
  // carries an explicit amount: a notification without Amount cannot prove the
  // sum that was actually paid, and crediting the pending transaction's own
  // amount would let a stub/forged body settle it as "paid in full".
  // Failures (REVERSED, REJECTED…) arrive without Amount and skip this check.
  const eventStatus = String(parsed.event || parsed.status || parsed.Status || parsed.payment_status || '');
  const isReversalStatus = /^(reversed|refund|refunded|chargeback)$/i.test(eventStatus);
  const isFailureStatus = /^(fail|failed|cancel|canceled|cancelled|declined|rejected|REVERSED|DEADLINE_EXPIRED|INSUFFICIENT_FUNDS)$/i.test(eventStatus) && !isReversalStatus;
  {
    const expectedRub = Math.round(Number(p.amount) * 100) / 100;
    let gotRub = null;
    if (providerCode === 'tbank' && parsed.Amount != null) {
      gotRub = Math.round(Number(parsed.Amount)) / 100; // kopecks → rubles
    }
    if (!isFailureStatus && !isReversalStatus) {
      if (gotRub == null || !Number.isFinite(gotRub)) {
        console.log(`[webhook/${providerCode}] amount missing in notification`);
        throw badRequest('Сумма платежа не передана');
      }
      if (gotRub !== expectedRub) {
        console.log(`[webhook/${providerCode}] amount mismatch: expected ${expectedRub}, got ${gotRub}`);
        throw badRequest('Сумма платежа не совпадает');
      }
    }
  }

  // NOTE: the status regexps below are anchored/exact on purpose — a loose
  // /paid/i would also match "unpaid", and /ok/i would match any word with
  // the "ok" substring, letting a non-payment webhook settle the transaction.
  // AUTHORIZED — это лишь резервирование средств, а не финальная оплата.
  // Зачисление баланса разрешено только по CONFIRMED (или универсальному
  // подтверждённому статусу), иначе последующий REVERSED оставлял бы деньги.
  const paid =
    /^(paid|succeeded|success|ok|accepted|confirmed)$/i.test(eventStatus) ||
    (providerCode === 'tbank' && parsed.Success === true && /^CONFIRMED$/i.test(eventStatus));
  if (!eventStatus) {
    // Ни статус, ни успех не переданы — такое уведомление ничего не
    // подтверждает. Раньше оно молча отвечало 200/OK, и платёж повисал.
    throw badRequest('Уведомление не содержит статуса платежа');
  }
  if (paid) {
    // Надёжность — в settlePayment: он сам блокирует строку и меняет статус
    // только из 'pending' в рамках одной транзакции. Вне-транзакционная
    // проверка p.status здесь была бы гонкой и мешала идемпотентности.
    await settlePayment(p.id);
  } else if (isReversalStatus) {
    // Отзыв авторизации/возврат после CONFIRMED: сторно уже зачисленных денег.
    await refundPayment(p.id);
  } else if (isFailureStatus) {
    // Only downgrade a still-pending payment. A late "failed" notification must
    // not overwrite an already-settled one — settlePayment has credited the
    // balance and written a `completed` ledger row by that point, so flipping
    // the row to 'failed' would make the ledger and the balance irreconcilable.
    await pool.query(
      `UPDATE payment_transactions SET status='failed'
       WHERE id = $1 AND status = 'pending'`,
      [p.id]
    );
  }
  // T-Bank requires "OK" response body
  return { received: true, ok: providerCode === 'tbank' };
}

/**
 * Integration point: build a real payment link for a provider.
 * Replace the switch bodies with official SDK calls once keys are available.
 */
async function createPaymentLink(provider, payment) {
  const cfg = provider.config || {};
  const amount = Number(payment.amount).toFixed(2);
  const appUrl = process.env.APP_URL || 'https://okiok.ru';
  switch (provider.code) {
    case 'tbank': {
      const terminalKey = cfg.terminal_key;
      const password    = cfg.password;
      if (!terminalKey || !password) {
        throw badRequest('Т-Банк: не заданы terminal_key или password');
      }
      const amountKopecks = Math.round(Number(payment.amount) * 100);
      const orderId = String(payment.id).replace(/-/g, '').slice(0, 50);
      const initParams = {
        TerminalKey: terminalKey,
        Amount: amountKopecks,
        OrderId: orderId,
        Description: `Пополнение баланса #${orderId}`,
        SuccessURL: `${appUrl}/payment-success`,
        FailURL: `${appUrl}/payment-error`,
        NotificationURL: `${appUrl}/api/payments/webhook/tbank`,
      };
      const token = generateTbankToken(initParams, password);
      const body = JSON.stringify({ ...initParams, Token: token });
      const data = await new Promise((resolve, reject) => {
        const req = https.request('https://securepay.tinkoff.ru/v2/Init', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
        }, (res) => {
          let buf = '';
          res.on('data', (c) => { buf += c; });
          res.on('end', () => {
            // Не-2xx от Т-Банка: тело может быть HTML-страницей ошибки —
            // парсим JSON всё равно, но объясняем причину понятным текстом.
            if (res.statusCode && res.statusCode >= 400) {
              console.error('[tbank-init] HTTP', res.statusCode, buf.slice(0, 500));
              return reject(badRequest(`Т-Банк: сервис недоступен (HTTP ${res.statusCode})`));
            }
            try { resolve(JSON.parse(buf)); } catch { reject(new Error('T-Bank: невалидный JSON ответ')); }
          });
        });
        req.on('error', reject);
        // Без таймаута зависший TCP-коннект держал бы запрос пользователя
        // (и сокет) бесконечно.
        req.setTimeout(15000, () => req.destroy(new Error('T-Bank: превышено время ожидания')));
        req.write(body);
        req.end();
      });
      if (data.Success === false || !data.PaymentURL) {
        console.error('[tbank-init] response:', JSON.stringify(data));
        const msg = data.Message || data.Details || 'T-Bank Init failed';
        throw badRequest(`Т-Банк: ${msg}`);
      }
      // Store external T-Bank PaymentId on the transaction for webhook matching
      if (data.PaymentId) {
        await pool.query(
          `UPDATE payment_transactions SET external_id = $1 WHERE id = $2`,
          [String(data.PaymentId), payment.id]
        );
      }
      return { paymentUrl: data.PaymentURL, terminalKey };
    }
    default:
      throw badRequest('Unsupported provider');
  }
}

export const ALLOWED_PROVIDER_CODES = PROVIDER_CODES;