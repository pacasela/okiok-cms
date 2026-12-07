-- =========================================================
-- 008_payments.sql — Payment providers & payment transactions
--
-- Only the 5 allowed providers are seeded: yoomoney (ЮMoney),
-- yookassa (ЮKassa), robokassa (РобоКасса), tbank (Т-Банк), lava (Lava).
-- All start disabled; the admin enables + configures keys in the admin UI.
-- =========================================================

-- ---------------------------------------------------------
-- 1. PAYMENT_PROVIDERS
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS payment_providers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text UNIQUE NOT NULL,
  name text NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  test_mode boolean NOT NULL DEFAULT true,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Seed the 5 allowed providers (disabled by default).
-- ON CONFLICT keeps this idempotent and never re-inserts duplicates.
INSERT INTO payment_providers (code, name, enabled, test_mode) VALUES
  ('yoomoney',  'ЮMoney',    false, true),
  ('yookassa',  'ЮKassa',    false, true),
  ('robokassa', 'РобоКасса', false, true),
  ('tbank',     'Т-Банк',    false, true),
  ('lava',      'Lava',      false, true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------
-- 2. PAYMENT_TRANSACTIONS — top-up ledger entries
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS payment_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  provider_id uuid REFERENCES payment_providers(id) ON DELETE SET NULL,
  amount numeric(12,2) NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'RUB',
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','paid','failed','canceled')),
  external_id text DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_payment_transactions_user ON payment_transactions(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_transactions_status ON payment_transactions(status);
CREATE INDEX IF NOT EXISTS idx_payment_transactions_external ON payment_transactions(external_id);