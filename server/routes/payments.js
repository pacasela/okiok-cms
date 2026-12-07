import express from 'express';
import pool from '../db.js';
import { auth, asyncHandler } from '../auth.js';
import { HttpError } from '../errors.js';
import {
  getProviderById, initiateTopUp, handleWebhook, ALLOWED_PROVIDER_CODES, testPaymentsAllowed,
} from '../payments.js';

const router = express.Router();

// GET /api/payments/providers — public list of active providers (for top-up page)
router.get(
  '/providers',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, code, name, enabled, test_mode FROM payment_providers
       WHERE enabled = true ORDER BY name ASC`
    );
    res.json({ providers: rows });
  })
);

// GET /api/payments/tbank-key — returns terminal key for SpeedPay widget
router.get(
  '/tbank-key',
  auth,
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT config FROM payment_providers WHERE code = 'tbank' AND enabled = true`
    );
    const cfg = rows[0]?.config;
    if (!cfg?.terminal_key) {
      return res.status(404).json({ error: 'Т-Банк не настроен' });
    }
    res.json({ terminalKey: cfg.terminal_key });
  })
);

// GET /api/payments/transactions — current user's payment history
router.get(
  '/transactions',
  auth,
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT pt.*, pp.name AS provider_name, pp.code AS provider_code
       FROM payment_transactions pt
       LEFT JOIN payment_providers pp ON pp.id = pt.provider_id
       WHERE pt.user_id = $1 ORDER BY pt.created_at DESC LIMIT 50`,
      [req.user.id]
    );
    res.json({ transactions: rows });
  })
);

// POST /api/payments/topup — initiate a top-up { provider, amount }
router.post(
  '/topup',
  auth,
  asyncHandler(async (req, res) => {
    const { provider, amount, currency } = req.body || {};
    if (!provider) return res.status(400).json({ error: 'provider обязателен' });
    if (!amount) return res.status(400).json({ error: 'amount обязателен' });

    const result = await initiateTopUp({
      userId: req.user.id,
      providerCode: provider,
      amount,
      currency: currency || 'RUB',
    });
    res.json(result);
  })
);

// POST /api/payments/webhook/:provider — payment system callback.
// T-Bank notification body arrives here. The global express.json() already parsed
// it into req.body as an object, so we use it directly.
router.post(
  '/webhook/:provider',
  asyncHandler(async (req, res) => {
    const { provider } = req.params;
    if (!ALLOWED_PROVIDER_CODES.has(provider)) {
      return res.status(400).json({ error: 'Unknown provider' });
    }
    let raw;
    if (Buffer.isBuffer(req.body)) {
      try { raw = JSON.parse(req.body.toString('utf8')); } catch { raw = {}; }
    } else if (typeof req.body === 'string') {
      try { raw = JSON.parse(req.body); } catch { raw = {}; }
    } else {
      raw = req.body || {};
    }
    if (provider === 'tbank') {
      if (Object.keys(raw).length === 0 && req.rawBody) {
        try {
          const fromRaw = JSON.parse(req.rawBody.toString('utf8'));
          raw = fromRaw;
        } catch (e2) {
          // rawBody parse failed — will be caught below
        }
      }
    }
    try {
      // Pass the untouched body too: T-Bank's Token is computed over the exact
      // bytes it sent, not over a re-serialized object.
      await handleWebhook(provider, raw, req.headers, req.rawBody);
    } catch (e) {
      console.error(`[webhook/${provider}] error:`, e.message);
      // 4xx = permanent problem in the notification (bad signature, wrong
      // amount, unknown payment): retrying it forever only spams the log.
      // 5xx is reserved for real transient failures (DB/network), so the PSP
      // does retry and a temporary outage cannot lose the user's money.
      const status = e instanceof HttpError && e.status >= 400 && e.status < 500
        ? e.status
        : 500;
      return res.status(status).json({
        error: status === 500 ? 'Ошибка обработки уведомления' : (e.publicMessage || 'Некорректное уведомление'),
      });
    }
    // T-Bank always requires plain "OK" text body with HTTP 200
    if (provider === 'tbank') {
      return res.status(200).type('text/plain').send('OK');
    }
    res.json({ received: true });
  })
);

// POST /api/payments/mock/:id — test fallback link target that settles a payment.
// Disabled in production: it credits the balance without a real payment.
router.post(
  '/mock/:id',
  auth,
  asyncHandler(async (req, res) => {
    // Двойная проверка: testPaymentsAllowed() уже включает NODE_ENV, но на
    // боевом контуре этот маршрут не должен существовать даже при сбросе флага.
    if (process.env.NODE_ENV === 'production' || !testPaymentsAllowed()) {
      return res.status(404).json({ error: 'Not found' });
    }
    const pay = await pool.query(`SELECT * FROM payment_transactions WHERE id = $1`, [req.params.id]);
    if (pay.rowCount === 0) return res.status(404).json({ error: 'Платёж не найден' });
    const p = pay.rows[0];
    if (p.user_id !== req.user.id) return res.status(403).json({ error: 'Нет доступа' });
    const { settlePayment } = await import('../payments.js');
    const settled = await settlePayment(p.id);
    res.json({ payment: settled });
  })
);

export default router;