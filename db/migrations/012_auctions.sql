-- =========================================================
-- 012_auctions.sql — Auctions module (OkiOk board)
--
-- Separates auctions from regular listings, adds bidding, "Buy now",
-- reserve price, escrow/transactions, post-auction arbitration & timers.
-- All changes are additive/idempotent (safe on a live DB).
--
-- NOTE: `disputes` already exists (007_orders.sql, order_id NOT NULL).
-- We ALTER it here to add auction columns and relax NOT NULL so an
-- auction dispute can exist without an order_id.
-- =========================================================

-- ---------------------------------------------------------
-- 1. LISTINGS: add a type column (regular / auction)
-- ---------------------------------------------------------
ALTER TABLE listings
  ADD COLUMN IF NOT EXISTS type text NOT NULL DEFAULT 'regular'
    CHECK (type IN ('regular', 'auction'));

CREATE INDEX IF NOT EXISTS idx_listings_type ON listings(type);

-- ---------------------------------------------------------
-- 2. AUCTIONS — 1:1 with listings (ad_id)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS auctions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ad_id uuid NOT NULL UNIQUE REFERENCES listings(id) ON DELETE CASCADE,
  start_price numeric(12,2) NOT NULL DEFAULT 0,
  current_price numeric(12,2) NOT NULL DEFAULT 0,
  min_step numeric(12,2) NOT NULL DEFAULT 0,
  buy_now_price numeric(12,2),
  reserve_price numeric(12,2),
  start_time timestamptz NOT NULL DEFAULT now(),
  end_time timestamptz NOT NULL,
  auto_extend boolean NOT NULL DEFAULT true,
  auto_extend_minutes int NOT NULL DEFAULT 5,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','active','completed','cancelled','expired','failed_reserve')),
  winner_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  winner_bid_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- Post-auction deal lifecycle (beyond auction status)
  deal_status text NOT NULL DEFAULT 'none'
    CHECK (deal_status IN ('none','awaiting_ship','shipped','awaiting_confirm','completed','refunded','cancelled')),
  ship_deadline timestamptz,
  confirm_deadline timestamptz,
  auto_confirm_days int NOT NULL DEFAULT 7,
  ship_days int NOT NULL DEFAULT 5
);
CREATE INDEX IF NOT EXISTS idx_auctions_ad ON auctions(ad_id);
CREATE INDEX IF NOT EXISTS idx_auctions_status ON auctions(status);
CREATE INDEX IF NOT EXISTS idx_auctions_end ON auctions(end_time);
CREATE INDEX IF NOT EXISTS idx_auctions_deal ON auctions(deal_status);

-- ---------------------------------------------------------
-- 3. BIDS
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS bids (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auction_id uuid NOT NULL REFERENCES auctions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  amount numeric(12,2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_bids_auction ON bids(auction_id, created_at);
CREATE INDEX IF NOT EXISTS idx_bids_user ON bids(user_id);

-- ---------------------------------------------------------
-- 4. AUCTION TRANSACTIONS (ledger for auction money moves)
--    type: reserve | charge | release | refund | transfer
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS auction_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auction_id uuid REFERENCES auctions(id) ON DELETE CASCADE,
  user_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  amount numeric(12,2) NOT NULL DEFAULT 0,
  type text NOT NULL
    CHECK (type IN ('reserve','charge','release','refund','transfer')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','completed','failed')),
  description text DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_at_auction ON auction_transactions(auction_id);
CREATE INDEX IF NOT EXISTS idx_at_user ON auction_transactions(user_id);

-- ---------------------------------------------------------
-- 5. DISPUTES (auction arbitration) — extend existing table
-- ---------------------------------------------------------
ALTER TABLE disputes
  ADD COLUMN IF NOT EXISTS auction_id uuid REFERENCES auctions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS chat_id uuid REFERENCES conversations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS admin_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS resolved_at timestamptz,
  ADD COLUMN IF NOT EXISTS decision text DEFAULT '',
  ADD COLUMN IF NOT EXISTS decision_winner text CHECK (decision_winner IN ('buyer','seller'));

-- Relax order_id NOT NULL so auction disputes may omit it, and allow the
-- existing 'status' CHECK (open, resolved) to include 'pending'.
ALTER TABLE disputes ALTER COLUMN order_id DROP NOT NULL;
ALTER TABLE disputes DROP CONSTRAINT IF EXISTS disputes_status_check;
ALTER TABLE disputes ADD CONSTRAINT disputes_status_check
  CHECK (status IN ('open','pending','resolved'));

-- The 007 status index already exists; add auction-specific ones.
CREATE INDEX IF NOT EXISTS idx_disputes_auction ON disputes(auction_id);
CREATE INDEX IF NOT EXISTS idx_disputes_status ON disputes(status);

-- ---------------------------------------------------------
-- 6. DISPUTE TIMERS
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS dispute_timers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dispute_id uuid NOT NULL REFERENCES disputes(id) ON DELETE CASCADE,
  timer_start timestamptz NOT NULL DEFAULT now(),
  timer_end timestamptz NOT NULL,
  reminded boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS idx_dt_dispute ON dispute_timers(dispute_id);
CREATE INDEX IF NOT EXISTS idx_dt_end ON dispute_timers(timer_end);

-- ---------------------------------------------------------
-- 7. CONVERSATIONS: auction chat fields
-- ---------------------------------------------------------
ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS is_auction_chat boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS auction_id uuid REFERENCES auctions(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_conversations_auction ON conversations(auction_id);

-- ---------------------------------------------------------
-- 8. AUCTION SETTINGS (admin module config, singleton)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS auction_settings (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled boolean NOT NULL DEFAULT true,
  listing_fee_type text NOT NULL DEFAULT 'percent'
    CHECK (listing_fee_type IN ('fixed','percent')),
  listing_fee_value numeric(10,2) NOT NULL DEFAULT 0,
  seller_commission_percent numeric(5,2) NOT NULL DEFAULT 0,
  min_step_percent numeric(5,2) NOT NULL DEFAULT 5,
  auto_extend_minutes int NOT NULL DEFAULT 5,
  auto_confirm_days int NOT NULL DEFAULT 7,
  ship_days int NOT NULL DEFAULT 5,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO auction_settings (id) VALUES (1)
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------
DROP TRIGGER IF EXISTS auctions_set_updated_at ON auctions;
CREATE TRIGGER auctions_set_updated_at
  BEFORE UPDATE ON auctions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS disputes_set_updated_at ON disputes;
CREATE TRIGGER disputes_set_updated_at
  BEFORE UPDATE ON disputes
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();