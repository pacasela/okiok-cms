-- =========================================================
-- 021_paid_services.sql — Платные услуги для компаний
--
-- Создаёт каталог платных услуг, заказы услуг и активные
-- бусты объявлений. Всё идемпотентно и безопасно для live-БД.
--
-- Таблицы:
--   * paid_services — каталог услуг (тарифы/плюшки).
--   * company_service_orders — заказы услуг (кто купил/владелец).
--   * company_boosts — активные бусты объявлений.
--
-- По умолчанию сидятся стартовые услуги из ТЗ:
--   boost_top (поднятие в топ), highlight (выделение),
--   package (пакет объявлений), premium_showcase (премиум-витрина),
--   seo_link (SEO-ссылка), analytics (статистика/аналитика),
--   unlimited_listings (безлимитные объявления),
--   verified_seller (спецбейдж «Проверенный продавец»).
-- =========================================================

-- ---------------------------------------------------------
-- 1. PAID SERVICES — каталог услуг
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS paid_services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text UNIQUE NOT NULL,
  name text NOT NULL,
  description text DEFAULT '',
  price numeric(12,2) NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'RUB',
  duration_days int NOT NULL DEFAULT 0,
  type text NOT NULL DEFAULT 'one_time'
    CHECK (type IN ('one_time','subscription','boost')),
  is_active boolean NOT NULL DEFAULT true,
  sort_order int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_paid_services_active ON paid_services(is_active);
CREATE INDEX IF NOT EXISTS idx_paid_services_type ON paid_services(type);

-- ---------------------------------------------------------
-- 2. COMPANY SERVICE ORDERS — заказы услуг
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS company_service_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  service_id uuid NOT NULL REFERENCES paid_services(id) ON DELETE RESTRICT,
  profile_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','active','expired','cancelled')),
  price numeric(12,2) NOT NULL DEFAULT 0,
  starts_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cso_company ON company_service_orders(company_id);
CREATE INDEX IF NOT EXISTS idx_cso_status ON company_service_orders(status);
CREATE INDEX IF NOT EXISTS idx_cso_company_status ON company_service_orders(company_id, status);

-- ---------------------------------------------------------
-- 3. COMPANY BOOSTS — активные бусты объявлений
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS company_boosts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  boost_type text NOT NULL DEFAULT 'top'
    CHECK (boost_type IN ('top','highlight','featured')),
  expires_at timestamptz,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_company_boosts_listing ON company_boosts(listing_id);
CREATE INDEX IF NOT EXISTS idx_company_boosts_active ON company_boosts(is_active);

-- ---------------------------------------------------------
-- 4. SEED — стартовые услуги (идемпотентно, ON CONFLICT)
-- ---------------------------------------------------------
INSERT INTO paid_services (code, name, description, price, currency, duration_days, type, sort_order)
VALUES
  ('boost_top', 'Поднятие в топ', 'Поднимает объявление в топ выдачи поиска и категории на выбранный срок.', 199, 'RUB', 7, 'boost', 1),
  ('highlight', 'Выделение объявления', 'Подсвечивает объявление в списке (яркая рамка + бейдж), повышая кликабельность.', 149, 'RUB', 30, 'boost', 2),
  ('package', 'Пакет объявлений', 'Пакет из N объявлений по сниженной цене.', 990, 'RUB', 30, 'one_time', 3),
  ('premium_showcase', 'Премиум-витрина', 'Продвижение компании: витрина в топе раздела «Компании» и спецоформление.', 1490, 'RUB', 30, 'subscription', 4),
  ('seo_link', 'SEO-ссылка на магазин', 'Красивая ссылка и SEO-оптимизация страницы магазина.', 590, 'RUB', 90, 'subscription', 5),
  ('analytics', 'Статистика и аналитика', 'Расширенная статистика и аналитика продаж компании.', 390, 'RUB', 30, 'subscription', 6),
  ('unlimited_listings', 'Безлимитные объявления', 'Без ограничения количества активных объявлений.', 1990, 'RUB', 30, 'subscription', 7),
  ('verified_seller', 'Проверенный продавец', 'Спецбейдж «Проверенный продавец» и значок доверия.', 490, 'RUB', 90, 'subscription', 8)
ON CONFLICT (code) DO NOTHING;