-- 036: Birthday field + Promo campaigns system

-- 1. Birthday column on profiles
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS birthday date;

-- 2. Promo campaigns
CREATE TABLE IF NOT EXISTS promo_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  code text NOT NULL UNIQUE,
  -- 'balance' = give N rubles to balance, 'discount_service' = discount on paid services
  -- 'discount_commission' = reduced commission
  type text NOT NULL CHECK (type IN ('balance', 'discount_service', 'discount_commission')),
  value numeric(12,2) NOT NULL DEFAULT 0,
  -- filter: 'all' = everyone, 'birthday' = only birthday people, 'new_users' = registered within N days
  filter_type text NOT NULL DEFAULT 'all' CHECK (filter_type IN ('all', 'birthday', 'new_users')),
  filter_new_users_days int DEFAULT NULL,
  -- applicable services for discount_service type (jsonb array of service codes)
  applicable_services jsonb DEFAULT '[]'::jsonb,
  -- validity
  starts_at timestamptz,
  ends_at timestamptz,
  -- limits
  max_uses_total int DEFAULT NULL,
  max_uses_per_user int DEFAULT 1,
  min_balance_topup numeric(12,2) DEFAULT 0,
  -- bonus amount when filter = 'birthday' (auto-granted on birthday)
  birthday_bonus_amount numeric(12,2) DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_promo_code ON promo_campaigns(code);
CREATE INDEX IF NOT EXISTS idx_promo_active ON promo_campaigns(is_active, starts_at, ends_at);

-- 3. Promo redemptions (who used what)
CREATE TABLE IF NOT EXISTS promo_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES promo_campaigns(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  amount numeric(12,2) NOT NULL DEFAULT 0,
  used_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(campaign_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_pr_campaign ON promo_redemptions(campaign_id);
CREATE INDEX IF NOT EXISTS idx_pr_user ON promo_redemptions(user_id);

-- 4. Birthday granted bonuses (prevent re-granting)
CREATE TABLE IF NOT EXISTS birthday_bonuses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL REFERENCES promo_campaigns(id) ON DELETE CASCADE,
  year int NOT NULL,
  amount numeric(12,2) NOT NULL DEFAULT 0,
  granted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id, campaign_id, year)
);

-- Trigger for updated_at
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS promo_campaigns_set_updated_at ON promo_campaigns;
CREATE TRIGGER promo_campaigns_set_updated_at
  BEFORE UPDATE ON promo_campaigns
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
