-- =========================================================
-- 023_services_overhaul.sql — Единая система платных услуг
--
-- Физлица: поднятие, выделение, VIP, срочное, сторис
-- Компании: пакеты + отдельные услуги
-- =========================================================

-- ---------------------------------------------------------
-- 1. Добавляем target в paid_services
-- ---------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='paid_services' AND column_name='target') THEN
    ALTER TABLE paid_services ADD COLUMN target text NOT NULL DEFAULT 'company'
      CHECK (target IN ('individual','company','package'));
  END IF;
END $$;

-- ---------------------------------------------------------
-- 2. USER SERVICE ORDERS — заказы услуг физлиц
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_service_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  service_id uuid NOT NULL REFERENCES paid_services(id) ON DELETE RESTRICT,
  listing_id uuid REFERENCES listings(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('pending','active','expired','cancelled')),
  price numeric(12,2) NOT NULL DEFAULT 0,
  starts_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_uso_user ON user_service_orders(user_id);
CREATE INDEX IF NOT EXISTS idx_uso_user_status ON user_service_orders(user_id, status);
CREATE INDEX IF NOT EXISTS idx_uso_listing ON user_service_orders(listing_id);
CREATE INDEX IF NOT EXISTS idx_uso_user_listing ON user_service_orders(user_id, listing_id, status);

-- ---------------------------------------------------------
-- 3. Очищаем старые данные и заполняем заново
--
-- Guarded: migrate.js re-runs ALL migration files on every deploy, so an
-- unconditional DELETE here used to wipe the live service catalog and all
-- company service orders each time (and would fail with an FK violation once
-- company_service_orders referenced rows — service_id is ON DELETE RESTRICT).
-- The deletes only run on the first application, before the new catalog has
-- been seeded.
-- ---------------------------------------------------------
DELETE FROM company_service_orders
  WHERE NOT EXISTS (SELECT 1 FROM paid_services WHERE code = 'bump');
DELETE FROM paid_services
  WHERE NOT EXISTS (SELECT 1 FROM paid_services WHERE code = 'bump');

-- ---------------------------------------------------------
-- 4. Услуги для физлиц
-- ---------------------------------------------------------
INSERT INTO paid_services (code, name, description, price, duration_days, type, target, sort_order)
VALUES
  ('bump', 'Поднятие в поиске', 'Поднимает объявление на первые позиции в выдаче поиска и категории.', 49, 3, 'boost', 'individual', 1),
  ('highlight', 'Выделение цветом', 'Яркая рамка и бейдж на карточке объявления — заметнее среди конкурентов.', 79, 7, 'boost', 'individual', 2),
  ('vip', 'VIP-объявление', 'Особый бейдж VIP, приоритет в выдаче, выделение золотом.', 199, 14, 'boost', 'individual', 3),
  ('urgent', 'Срочное', 'Пометка «Срочно» на объявлении — привлекает внимание покупателей.', 29, 3, 'boost', 'individual', 4),
  ('story', 'Сторис', 'Публикация личной сторис (24 часа). Стоимость за каждую публикацию.', 19, 1, 'one_time', 'individual', 5)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------
-- 5. Пакеты услуг для компаний
-- ---------------------------------------------------------
INSERT INTO paid_services (code, name, description, price, duration_days, type, target, sort_order)
VALUES
  ('pkg_basic', 'Базовый', 'Поднятие в топ (×2), выделение (×3), до 50 объявлений. Начните продавать эффективнее.', 990, 30, 'subscription', 'package', 10),
  ('pkg_advanced', 'Продвинутый', 'Всё из «Базовый» + VIP-бейдж на магазин, верификация, SEO-ссылка, безлимит объявлений.', 2490, 30, 'subscription', 'package', 11),
  ('pkg_premium', 'Премиум', 'Всё из «Продвинутый» + премиум-витрина, приоритет в каталоге, расширенная аналитика.', 4990, 30, 'subscription', 'package', 12)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------
-- 6. Отдельные услуги для компаний
-- ---------------------------------------------------------
INSERT INTO paid_services (code, name, description, price, duration_days, type, target, sort_order)
VALUES
  ('co_bump', 'Поднятие в топ', 'Поднимает объявление компании в топ выдачи на 7 дней.', 199, 7, 'boost', 'company', 20),
  ('co_highlight', 'Выделение объявления', 'Яркая рамка и бейдж на карточке объявления на 30 дней.', 149, 30, 'boost', 'company', 21),
  ('co_vip_magazine', 'VIP-магазин', 'Особое оформление магазина и VIP-бейдж на 30 дней.', 990, 30, 'subscription', 'company', 22),
  ('co_verified', 'Проверенный продавец', 'Бейдж доверия «Проверенный продавец» на 90 дней.', 490, 90, 'subscription', 'company', 23),
  ('co_unlimited', 'Безлимитные объявления', 'Снятие лимита на количество объявлений на 30 дней.', 1990, 30, 'subscription', 'company', 24),
  ('co_seo', 'SEO-ссылка', 'Красивая ссылка и SEO-оптимизация страницы магазина на 90 дней.', 590, 90, 'subscription', 'company', 25),
  ('co_analytics', 'Аналитика', 'Расширенная статистика просмотров, переходов, конверсии на 30 дней.', 390, 30, 'subscription', 'company', 26),
  ('co_premium_vitrina', 'Премиум-витрина', 'Компания в топе каталога «Магазины» с.special-оформлением на 30 дней.', 1490, 30, 'subscription', 'company', 27)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------
-- 7. Предыдущий пакеты больше не нужны, чистим company_boosts
-- ---------------------------------------------------------
-- company_boosts остаётся как есть
