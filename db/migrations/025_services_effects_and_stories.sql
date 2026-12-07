-- 025_services_effects_and_stories.sql
-- is_premium, analytics, free_stories counter

-- 1. is_premium в companies
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'companies' AND column_name = 'is_premium'
  ) THEN
    ALTER TABLE companies ADD COLUMN is_premium boolean NOT NULL DEFAULT false;
  END IF;
END $$;

-- 2. Таблица аналитики
CREATE TABLE IF NOT EXISTS company_analytics_daily (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  date        date NOT NULL DEFAULT CURRENT_DATE,
  views       integer NOT NULL DEFAULT 0,
  contacts    integer NOT NULL DEFAULT 0,
  favorites   integer NOT NULL DEFAULT 0,
  messages    integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, date)
);
CREATE INDEX IF NOT EXISTS idx_company_analytics_daily_cd ON company_analytics_daily(company_id, date DESC);

-- 3. Счётчик бесплатных сторис за месяц
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'profiles' AND column_name = 'free_stories_used'
  ) THEN
    ALTER TABLE profiles ADD COLUMN free_stories_used integer NOT NULL DEFAULT 0;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'profiles' AND column_name = 'free_stories_month'
  ) THEN
    ALTER TABLE profiles ADD COLUMN free_stories_month text;
  END IF;
END $$;
