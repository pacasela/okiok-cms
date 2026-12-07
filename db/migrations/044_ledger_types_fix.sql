-- =========================================================
-- 044_ledger_types_fix.sql — align ledger schemas with runtime code
--
-- The server writes ledger rows whose types are not allowed by the
-- CHECK constraints created in the original migrations, so every fee
-- / commission insert fails at runtime with a check violation:
--   * fees.js inserts order_transactions.type = 'platform_fee'
--     (007_orders.sql allows only hold/release/refund/manual/topup/withdrawal)
--   * auctions.js / auction_disputes.js insert auction_transactions
--     .type = 'buyer_fee' | 'seller_commission' | 'platform_fee'
--     (012_auctions.sql allows only reserve/charge/release/refund/transfer)
-- Also, operator.js and promos.js insert payment_transactions with
-- (type, description) columns that were never added by any migration.
-- =========================================================

-- ─── 1. order_transactions: allow platform_fee ───────────────────────────────
ALTER TABLE order_transactions DROP CONSTRAINT IF EXISTS order_transactions_type_check;
ALTER TABLE order_transactions
  ADD CONSTRAINT order_transactions_type_check
    CHECK (type IN ('hold','release','refund','manual','topup','withdrawal','platform_fee'));

-- ─── 2. auction_transactions: allow fee/commission types ─────────────────────
ALTER TABLE auction_transactions DROP CONSTRAINT IF EXISTS auction_transactions_type_check;
ALTER TABLE auction_transactions
  ADD CONSTRAINT auction_transactions_type_check
    CHECK (type IN ('reserve','charge','release','refund','transfer',
                    'buyer_fee','seller_commission','platform_fee'));

-- ─── 3. payment_transactions: add ledger columns used by the code ────────────
ALTER TABLE payment_transactions ADD COLUMN IF NOT EXISTS type text DEFAULT '';
ALTER TABLE payment_transactions ADD COLUMN IF NOT EXISTS description text DEFAULT '';
CREATE INDEX IF NOT EXISTS idx_pt_type ON payment_transactions(type);
