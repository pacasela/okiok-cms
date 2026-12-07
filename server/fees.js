import pool from './db.js';

/**
 * Fee engine for OkiOk board.
 *
 * Total fee on escrow release = merchant_fee + platform_margin.
 *   - merchant_fee covers T-Bank acquiring cost (~2.5%)
 *   - platform_margin is OkiOk's revenue (default 3%)
 *
 * The fee is deducted when escrow funds are released to the seller.
 * Seller receives: price - total_fee into balance (withdrawable).
 * bonus_balance is only for promo credits / bonuses (site-only spend).
 */

/**
 * Read fee settings from site_settings (singleton row id=1).
 *
 * `executor` defaults to the pool. ALWAYS pass the transaction client when
 * calling from inside a transaction: this query used to grab a *second*
 * connection from the pool while the caller already pinned one holding
 * FOR UPDATE locks. With `max: 20` that deadlocks the whole app under load —
 * every release then times out after connectionTimeoutMillis and rolls back.
 */
export async function getFeeSettings(executor = pool) {
  const { rows } = await executor.query(
    `SELECT merchant_fee_percent, platform_margin_percent FROM site_settings WHERE id = 1`
  );
  const s = rows[0] || {};
  return {
    merchantFeePercent: Number(s.merchant_fee_percent ?? 2.5),
    platformMarginPercent: Number(s.platform_margin_percent ?? 3.0),
  };
}

/**
 * Round a monetary amount to 2 decimals (kopecks).
 * All money columns are numeric(12,2), so every computed amount must go
 * through this or the ledger stops reconciling against profiles.balance.
 */
export function round2(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.sign(v) * Math.round(Math.abs(v) * 100 + Number.EPSILON * Math.abs(v)) / 100;
}

/**
 * Calculate fees for a given price.
 * Returns { merchantFee, platformFee, totalFee, sellerReceived }.
 *
 * NOTE: the previous implementation did `Math.round(amt * percent) / 100`,
 * which rounds the *product* to a whole number before scaling — on a 1 ₽ sale
 * at 2.5% it produced a 0.03 ₽ fee (a 3× overcharge) and, worse, made
 * `sum(order_transactions.amount)` disagree with `profiles.balance`.
 */
export function calculateFees(price, merchantFeePercent, platformMarginPercent) {
  const amt = Number(price);
  const merchantFee = round2((amt * Number(merchantFeePercent)) / 100);
  const platformFee = round2((amt * Number(platformMarginPercent)) / 100);
  const totalFee = round2(merchantFee + platformFee);
  // Never credit a negative amount: admin-writable fee percentages (up to 50%
  // each) can otherwise exceed the sale price and subtract from the seller.
  const sellerReceived = Math.max(0, round2(amt - totalFee));
  return { merchantFee, platformFee, totalFee, sellerReceived };
}

/**
 * Apply fees during escrow release.
 * Deducts total_fee from the release and credits:
 *   - seller: sellerReceived (goes to bonus_balance for site services)
 *   - platform: totalFee stays in the system as revenue
 *
 * @param {object} client - DB client in a transaction
 * @param {string} orderId
 * @param {number} price - order price
 * @param {object} feeSettings - { merchantFeePercent, platformMarginPercent }
 */
export async function applyFeesOnRelease(client, orderId, price, feeSettings) {
  const { merchantFee, platformFee, totalFee, sellerReceived } = calculateFees(
    price,
    feeSettings.merchantFeePercent,
    feeSettings.platformMarginPercent,
  );

  // Update order with fee breakdown
  await client.query(
    `UPDATE orders SET merchant_fee = $1, platform_fee = $2, seller_received = $3 WHERE id = $4`,
    [merchantFee, platformFee, sellerReceived, orderId]
  );

  // Credit seller: balance (withdrawable to bank card via withdrawal request)
  await client.query(
    `UPDATE profiles SET balance = balance + $1 WHERE id = (
       SELECT seller_id FROM orders WHERE id = $2
     )`,
    [sellerReceived, orderId]
  );

  // Record fee transaction
  await client.query(
    `INSERT INTO order_transactions (order_id, type, amount, from_user_id, to_user_id, status, comment)
     VALUES ($1, 'platform_fee', $2, $3, $4, 'completed', $5)`,
    [
      orderId,
      totalFee,
      (await client.query(`SELECT buyer_id FROM orders WHERE id = $1`, [orderId])).rows[0]?.buyer_id,
      (await client.query(`SELECT seller_id FROM orders WHERE id = $1`, [orderId])).rows[0]?.seller_id,
      `Комиссия: ${merchantFee} ₽ (банк) + ${platformFee} ₽ (сервис)`,
    ]
  );

  return { merchantFee, platformFee, totalFee, sellerReceived };
}
