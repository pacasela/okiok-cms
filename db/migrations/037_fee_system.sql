-- 037_fee_system.sql
-- Dual balance, platform fees, seller withdrawal system

-- ─── 1. Dual balance: bonus_balance for site services ─────────────────────────
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS bonus_balance numeric(12,2) DEFAULT 0 NOT NULL;

-- ─── 2. Fee settings in site_settings ─────────────────────────────────────────
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS merchant_fee_percent numeric(5,2) DEFAULT 2.50 NOT NULL;
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS platform_margin_percent numeric(5,2) DEFAULT 3.00 NOT NULL;
-- Total fee = merchant_fee + platform_margin (shown to users)
-- merchant_fee covers T-Bank acquiring cost
-- platform_margin is OkiOk's revenue

-- ─── 3. Seller withdrawal requests ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS withdrawal_requests (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  amount numeric(12,2) NOT NULL,
  status text DEFAULT 'pending' NOT NULL,
  -- pending / approved / processing / completed / rejected
  bank_details text DEFAULT '' NOT NULL,
  -- JSON or text with card/bank info for manual transfer
  admin_comment text DEFAULT '' NOT NULL,
  processed_by uuid,
  processed_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT withdrawal_requests_pkey PRIMARY KEY (id),
  CONSTRAINT withdrawal_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id),
  CONSTRAINT withdrawal_requests_status_check CHECK (
    status IN ('pending', 'approved', 'processing', 'completed', 'rejected')
  )
);

-- ─── 4. Add fee columns to orders ─────────────────────────────────────────────
ALTER TABLE orders ADD COLUMN IF NOT EXISTS merchant_fee numeric(12,2) DEFAULT 0 NOT NULL;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS platform_fee numeric(12,2) DEFAULT 0 NOT NULL;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS seller_received numeric(12,2) DEFAULT 0 NOT NULL;
-- merchant_fee + platform_fee = total deduction from buyer's payment
-- seller_received = price - fees

-- ─── 5. Extend order_transactions types ────────────────────────────────────────
-- (no schema change needed, 'type' is free text)

-- ─── 6. Extend auction_settings with fee-related fields ───────────────────────
ALTER TABLE auction_settings ADD COLUMN IF NOT EXISTS commission_type text DEFAULT 'progressive' NOT NULL;
-- 'progressive' = existing tier-based, 'flat' = simple percent
ALTER TABLE auction_settings ADD COLUMN IF NOT EXISTS flat_commission_percent numeric(5,2) DEFAULT 0 NOT NULL;
-- Used when commission_type = 'flat'
