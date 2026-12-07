-- 024_listing_limits_seo_slug.sql
-- Listing limits per category + SEO slug for company service orders

-- ============================================================
-- 1. Таблица лимитов объявлений
-- Хранит: сколько бесплатных объявлений разрешено в категории,
-- сколько стоит каждое следующее (если нет пакета).
-- ============================================================
CREATE TABLE IF NOT EXISTS listing_limits (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id     uuid NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  target          text NOT NULL CHECK (target IN ('individual', 'company')),
  free_count      integer NOT NULL DEFAULT 0,
  price_per_extra numeric(10,2) NOT NULL DEFAULT 0,
  is_active       boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (category_id, target)
);

-- Индекс для быстрого поиска
CREATE INDEX IF NOT EXISTS idx_listing_limits_cat_target ON listing_limits(category_id, target);

-- ============================================================
-- 2. Столбец seo_slug в company_service_orders
-- При покупке SEO-услуги пользователь вводит желаемый slug
-- ============================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'company_service_orders' AND column_name = 'seo_slug'
  ) THEN
    ALTER TABLE company_service_orders ADD COLUMN seo_slug text;
  END IF;
END $$;

-- ============================================================
-- 3. Столбец seo_slug в paid_services для SEO-услуг
-- (не обязателен, но удобно для шаблонов)
-- ============================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'paid_services' AND column_name = 'requires_slug'
  ) THEN
    ALTER TABLE paid_services ADD COLUMN requires_slug boolean NOT NULL DEFAULT false;
  END IF;
END $$;

-- Помечаем SEO-услугу как требующую slug
UPDATE paid_services SET requires_slug = true WHERE code = 'co_seo';

-- ============================================================
-- 4. Дефолтные лимиты: по 2 бесплатных объявления на все категории
-- ============================================================
INSERT INTO listing_limits (category_id, target, free_count, price_per_extra)
SELECT c.id, 'individual', 2, 10.00
FROM categories c
ON CONFLICT (category_id, target) DO NOTHING;

INSERT INTO listing_limits (category_id, target, free_count, price_per_extra)
SELECT c.id, 'company', 3, 15.00
FROM categories c
ON CONFLICT (category_id, target) DO NOTHING;
