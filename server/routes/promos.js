import express from 'express';
import rateLimit from 'express-rate-limit';
import { auth, asyncHandler } from '../auth.js';
import {
  applyPromoCode,
  getActivePromos,
  getPromoDiscountForService,
  consumePromoDiscount,
} from '../promos.js';

const router = express.Router();
const promoCheckLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много проверок промокода, попробуйте позже' },
});

// POST /api/promos/apply (auth) — apply a promo code
router.post(
  '/apply',
  auth,
  asyncHandler(async (req, res) => {
    const { code } = req.body || {};
    if (!code || !code.trim()) {
      return res.status(400).json({ error: 'Введите промокод' });
    }
    const result = await applyPromoCode({ code: code.trim(), userId: req.user.id });
    res.json(result);
  })
);

// GET /api/promos/active (auth) — list active promos for the user
router.get(
  '/active',
  auth,
  asyncHandler(async (req, res) => {
    const promos = await getActivePromos(req.user.id);
    res.json({ promos });
  })
);

// POST /api/promos/check-discount — check if a promo gives discount on a service.
// auth нужен, чтобы не давать анонимную поверхность перебора промокодов.
router.post(
  '/check-discount',
  auth,
  promoCheckLimiter,
  asyncHandler(async (req, res) => {
    const { code, service_code } = req.body || {};
    const safeCode = String(code || '').trim().slice(0, 64);
    const safeService = String(service_code || '').trim().slice(0, 64);
    if (!safeCode || !safeService) return res.status(400).json({ error: 'code и service_code обязательны' });
    const discount = await getPromoDiscountForService({ code: safeCode, serviceCode: safeService });
    res.json({ discount });
  })
);

// POST /api/promos/consume-discount (auth) — применить скидку к сумме услуги
// и atomic-записать использование промокода. Возвращает сумму к оплате.
router.post(
  '/consume-discount',
  auth,
  asyncHandler(async (req, res) => {
    const { code, service_code, base_amount } = req.body || {};
    if (!code || !code.trim()) {
      return res.status(400).json({ error: 'Введите промокод' });
    }
    const result = await consumePromoDiscount({
      code: code.trim(),
      userId: req.user.id,
      serviceCode: service_code,
      baseAmount: base_amount,
    });
    res.json(result);
  })
);

export default router;
