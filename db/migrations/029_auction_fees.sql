-- =========================================================
-- 029_auction_fees.sql — Osta.ee-style fee model
--
-- Replaces flat seller_commission_percent with sliding-scale
-- tiers. Adds buyer platform fee and free listing allowance.
-- =========================================================

-- Sliding-scale commission tiers (stored as JSONB array).
-- Each tier: { "from": 0, "to": 5000, "percent": 12 }
-- The last tier has no upper bound (to = null).
ALTER TABLE auction_settings
  ADD COLUMN IF NOT EXISTS commission_tiers jsonb NOT NULL DEFAULT '[
    {"from":0,"to":5000,"percent":12},
    {"from":5001,"to":25000,"percent":6},
    {"from":25001,"to":250000,"percent":2},
    {"from":250001,"to":null,"percent":1}
  ]';

-- Buyer platform fee: fixed amount charged on each successful purchase.
ALTER TABLE auction_settings
  ADD COLUMN IF NOT EXISTS buyer_platform_fee numeric(10,2) NOT NULL DEFAULT 10;

-- Max purchases per day before buyer fee is waived.
ALTER TABLE auction_settings
  ADD COLUMN IF NOT EXISTS buyer_platform_fee_daily_limit int NOT NULL DEFAULT 3;

-- Free listings per month before listing fee applies.
ALTER TABLE auction_settings
  ADD COLUMN IF NOT EXISTS free_listings_per_month int NOT NULL DEFAULT 5;

-- Listing fee: charged only after free allotment is used up.
-- (existing listing_fee_type + listing_fee_value are reused)

-- Drop old flat commission column (superseded by tiers).
-- We keep it for backwards compat but it's ignored now.
-- UPDATE auction_settings SET seller_commission_percent = 0;
