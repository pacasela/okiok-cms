-- =========================================================
-- 010_integrations.sql — Этап 11: Интеграции, пользователи, доп. элементы
--
-- Задачи 11, 12, 13 из ТЗ:
--   Задача 11 (интеграции): настройки карт/аналитики/telegram/sms/доставки,
--     координаты lat/lng для listings и companies.
--   Задача 12 (пользователи): rating, verified, phone_verified в profiles.
--   Задача 13 (корзина, магазины, категории с флагами): таблица cart_items,
--     флаги/фильтры категорий.
--
-- Всё идемпотентно и безопасно для live-БД (ADD COLUMN IF NOT EXISTS).
-- =========================================================

-- ---------------------------------------------------------
-- 1. PROFILES — рейтинг, верификация, телефон
-- ---------------------------------------------------------
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS rating numeric(3,1) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS phone_verified boolean NOT NULL DEFAULT false;

-- ---------------------------------------------------------
-- 2. CATEGORIES — флаги (платная, безопасная сделка, обязательная)
--    и набор фильтров (jsonb)
-- ---------------------------------------------------------
ALTER TABLE categories
  ADD COLUMN IF NOT EXISTS is_paid boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS has_safe_deal boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS required boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS filters jsonb NOT NULL DEFAULT '[]'::jsonb;

-- ---------------------------------------------------------
-- 3. LISTINGS — координаты для карты
-- ---------------------------------------------------------
ALTER TABLE listings
  ADD COLUMN IF NOT EXISTS lat double precision,
  ADD COLUMN IF NOT EXISTS lng double precision;

-- ---------------------------------------------------------
-- 4. COMPANIES — координаты для карты
-- ---------------------------------------------------------
ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS lat double precision,
  ADD COLUMN IF NOT EXISTS lng double precision;

-- ---------------------------------------------------------
-- 5. SITE SETTINGS — настройки интеграций (карты, аналитика,
--    онлайн-консультант, telegram, смс, доставка)
-- ---------------------------------------------------------
ALTER TABLE site_settings
  ADD COLUMN IF NOT EXISTS map_provider text NOT NULL DEFAULT 'yandex',
  ADD COLUMN IF NOT EXISTS analytics_head text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS analytics_body text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS online_consultant_code text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS telegram_bot_token text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS telegram_admin_chat_id text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS sms_provider text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS delivery_provider text NOT NULL DEFAULT '';

-- ---------------------------------------------------------
-- 6. NOTIFICATION SETTINGS — telegram_chat_id для адресных
--    telegram-уведомлений пользователю
-- ---------------------------------------------------------
ALTER TABLE notification_settings
  ADD COLUMN IF NOT EXISTS telegram_chat_id text NOT NULL DEFAULT '';

-- ---------------------------------------------------------
-- 7. CART ITEMS — корзина пользователя
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS cart_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  listing_id uuid NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  quantity int NOT NULL DEFAULT 1 CHECK (quantity > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, listing_id)
);
CREATE INDEX IF NOT EXISTS idx_cart_items_user ON cart_items(user_id);
CREATE INDEX IF NOT EXISTS idx_cart_items_listing ON cart_items(listing_id);