-- =========================================================
-- 007_orders.sql — User balance, Safe deals (escrow), Disputes
--
-- Adds to profiles: balance (available) + held_amount (blocked in
-- escrow). Creates orders / order_transactions / disputes tables.
-- All additive/idempotent (safe to run on a live DB).
-- =========================================================

-- ---------------------------------------------------------
-- 1. PROFILES: balance & held (escrow) amounts
-- ---------------------------------------------------------
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS balance numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS held_amount numeric(12,2) NOT NULL DEFAULT 0;

-- ---------------------------------------------------------
-- 2. ORDERS — a "safe deal" between a buyer and a seller
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid REFERENCES listings(id) ON DELETE SET NULL,
  buyer_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  seller_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  order_type text NOT NULL DEFAULT 'physical'
    CHECK (order_type IN ('physical','digital','service','rent','booking')),
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  price numeric(12,2) NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'RUB',
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','in_progress','completed','cancelled','disputed','refunded')),
  payment_status text NOT NULL DEFAULT 'pending'
    CHECK (payment_status IN ('pending','held','released','refunded')),
  auto_confirm_days int NOT NULL DEFAULT 7,
  buyer_confirmed boolean NOT NULL DEFAULT false,
  seller_confirmed boolean NOT NULL DEFAULT false,
  confirm_deadline timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  cancelled_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_orders_buyer ON orders(buyer_id);
CREATE INDEX IF NOT EXISTS idx_orders_seller ON orders(seller_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_listing ON orders(listing_id);

-- ---------------------------------------------------------
-- 3. ORDER_TRANSACTIONS — ledger / audit history
--    type: hold | release | refund | manual | topup | withdrawal
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS order_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid REFERENCES orders(id) ON DELETE CASCADE,
  type text NOT NULL
    CHECK (type IN ('hold','release','refund','manual','topup','withdrawal')),
  amount numeric(12,2) NOT NULL DEFAULT 0,
  from_user_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  to_user_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'completed'
    CHECK (status IN ('pending','completed','failed')),
  reference text DEFAULT '',
  comment text DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ot_order ON order_transactions(order_id);
CREATE INDEX IF NOT EXISTS idx_ot_user ON order_transactions(from_user_id, to_user_id);
CREATE INDEX IF NOT EXISTS idx_ot_type ON order_transactions(type);

-- ---------------------------------------------------------
-- 4. DISPUTES — arbitration cases
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  buyer_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  seller_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  reason text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','resolved')),
  resolution text DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid REFERENCES profiles(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_disputes_order ON disputes(order_id);
CREATE INDEX IF NOT EXISTS idx_disputes_status ON disputes(status);