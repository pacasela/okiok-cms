-- =========================================================
-- 001_ads.sql — схема модуля рекламы OkiOk.
--
-- Миграция идемпотентна: CREATE TABLE IF NOT EXISTS,
-- CREATE INDEX IF NOT EXISTS и INSERT ... ON CONFLICT DO NOTHING.
-- Повторное применение не перезаписывает кампании и настройки слотов.
-- =========================================================

-- gen_random_uuid() используется для всех uuid-первичных ключей.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- =========================================================
-- 1. РЕКЛАМНЫЕ СЛОТЫ
-- =========================================================
CREATE TABLE IF NOT EXISTS ad_slots (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  description text NOT NULL DEFAULT '',
  location    text NOT NULL DEFAULT '',
  format      text NOT NULL DEFAULT 'banner',
  is_active   boolean NOT NULL DEFAULT true,
  settings    jsonb NOT NULL DEFAULT '{}'::jsonb,
  sort_order  int NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ad_slots_active_sort ON ad_slots (is_active, sort_order);

-- Встроенные слоты. Это не демо-данные, а каркас страниц: без них
-- публичные эндпоинты не смогут вернуть ни одного допустимого slot id.
INSERT INTO ad_slots (id, name, description, location, format, is_active, settings, sort_order)
VALUES
  ('hero', 'Главный баннер',
   'Широкий рекламный баннер в верхней части главной страницы',
   'Главная страница — верх', 'banner', true, '{}'::jsonb, 10),
  ('home_after_categories', 'Блок после категорий',
   'Рекламный блок сразу после сетки категорий',
   'Главная страница — после категорий', 'banner', true, '{}'::jsonb, 20),
  ('shops_promoted', 'Рекомендуемые магазины',
   'Блок продвигаемых магазинов с бейджами',
   'Главная страница — блок магазинов', 'shop', true, '{}'::jsonb, 30),
  ('category_page', 'Страница категории',
   'Баннер над списком объявлений категории',
   'Страница категории — верх', 'banner', true, '{}'::jsonb, 40),
  ('listing_page', 'Страница объявления',
   'Рекламный блок в боковой колонке объявления',
   'Страница объявления — боковая колонка', 'banner', true, '{}'::jsonb, 50),
  ('search_results', 'Результаты поиска',
   'Баннер над выдачей поиска',
   'Страница поиска — верх', 'banner', true, '{}'::jsonb, 60)
ON CONFLICT (id) DO NOTHING;

-- =========================================================
-- 2. КАМПАНИИ
-- =========================================================
CREATE TABLE IF NOT EXISTS ad_campaigns (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slot_id             text NOT NULL REFERENCES ad_slots(id) ON DELETE CASCADE,
  name                text NOT NULL,
  type                text NOT NULL DEFAULT 'banner'
                      CHECK (type IN ('banner', 'image', 'html', 'video')),
  status              text NOT NULL DEFAULT 'active'
                      CHECK (status IN ('draft', 'active', 'paused', 'archived')),
  image_url           text,
  mobile_image_url    text,
  title               text NOT NULL DEFAULT '',
  description         text NOT NULL DEFAULT '',
  cta_text            text NOT NULL DEFAULT '',
  target_url          text,
  starts_at           timestamptz,
  ends_at             timestamptz,
  priority            int NOT NULL DEFAULT 0,
  sort_order          int NOT NULL DEFAULT 0,
  is_active           boolean NOT NULL DEFAULT true,
  auto_rotate         boolean NOT NULL DEFAULT false,
  rotation_interval_ms int NOT NULL DEFAULT 5000 CHECK (rotation_interval_ms >= 0),
  devices             jsonb NOT NULL DEFAULT '["desktop","tablet","mobile"]'::jsonb,
  regions             jsonb,
  audience            jsonb,
  max_impressions     int,
  impression_count    int NOT NULL DEFAULT 0,
  click_count         int NOT NULL DEFAULT 0,
  created_by          uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),

  -- Только абсолютный http(s) или относительный путь с ОДНИМ ведущим '/'.
  -- '//evil.com' и 'javascript:...' запрещены.
  CONSTRAINT ad_campaigns_target_url_safe
    CHECK (target_url IS NULL OR target_url ~* '^(https?://|/([^/]|$))'),
  CONSTRAINT ad_campaigns_image_url_safe
    CHECK (image_url IS NULL OR image_url ~* '^https?://' OR image_url LIKE '/uploads/%'),
  CONSTRAINT ad_campaigns_mobile_image_url_safe
    CHECK (mobile_image_url IS NULL OR mobile_image_url ~* '^https?://' OR mobile_image_url LIKE '/uploads/%')
);

CREATE INDEX IF NOT EXISTS idx_ad_campaigns_slot_active
  ON ad_campaigns (slot_id, is_active, priority DESC, sort_order);
CREATE INDEX IF NOT EXISTS idx_ad_campaigns_dates
  ON ad_campaigns (starts_at, ends_at);
CREATE INDEX IF NOT EXISTS idx_ad_campaigns_active_dates
  ON ad_campaigns (is_active, starts_at, ends_at);
CREATE INDEX IF NOT EXISTS idx_ad_campaigns_status
  ON ad_campaigns (status);
CREATE INDEX IF NOT EXISTS idx_ad_campaigns_created_by
  ON ad_campaigns (created_by);

-- =========================================================
-- 3. ВСПЛЫВАЮЩИЕ ОКНА
--
-- regions / impression_count / click_count добавлены намеренно:
-- публичный /popups?region= фильтрует по региону, а /events должен
-- инкрементить счётчики и для поп-апов, и для кампаний.
-- =========================================================
CREATE TABLE IF NOT EXISTS ad_popups (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name             text NOT NULL,
  title            text NOT NULL DEFAULT '',
  body             text NOT NULL DEFAULT '',
  image_url        text,
  cta_text         text NOT NULL DEFAULT '',
  target_url       text,
  is_active        boolean NOT NULL DEFAULT true,
  priority         int NOT NULL DEFAULT 0,
  start_at         timestamptz,
  end_at           timestamptz,
  delay_seconds    int NOT NULL DEFAULT 0 CHECK (delay_seconds >= 0),
  visible_seconds  int NOT NULL DEFAULT 5 CHECK (visible_seconds >= 0),
  logic            text NOT NULL DEFAULT 'AND' CHECK (logic IN ('AND', 'OR')),
  conditions       jsonb NOT NULL DEFAULT '{}'::jsonb,
  frequency        jsonb NOT NULL DEFAULT '{}'::jsonb,
  audience         jsonb,
  regions          jsonb,
  devices          jsonb NOT NULL DEFAULT '["desktop","tablet","mobile"]'::jsonb,
  impression_count int NOT NULL DEFAULT 0,
  click_count      int NOT NULL DEFAULT 0,
  created_by       uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT ad_popups_target_url_safe
    CHECK (target_url IS NULL OR target_url ~* '^(https?://|/([^/]|$))'),
  CONSTRAINT ad_popups_image_url_safe
    CHECK (image_url IS NULL OR image_url ~* '^https?://' OR image_url LIKE '/uploads/%')
);

CREATE INDEX IF NOT EXISTS idx_ad_popups_active_priority
  ON ad_popups (is_active, priority DESC);
CREATE INDEX IF NOT EXISTS idx_ad_popups_dates
  ON ad_popups (start_at, end_at);
CREATE INDEX IF NOT EXISTS idx_ad_popups_created_by
  ON ad_popups (created_by);

-- =========================================================
-- 4. ПРОДВИЖЕНИЕ МАГАЗИНОВ
-- =========================================================
CREATE TABLE IF NOT EXISTS ad_shop_promotions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  badge_text  text NOT NULL DEFAULT '',
  is_active   boolean NOT NULL DEFAULT true,
  priority    int NOT NULL DEFAULT 0,
  starts_at   timestamptz,
  ends_at     timestamptz,
  created_by  uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id)
);

CREATE INDEX IF NOT EXISTS idx_ad_shop_promotions_active
  ON ad_shop_promotions (is_active, priority DESC);
CREATE INDEX IF NOT EXISTS idx_ad_shop_promotions_dates
  ON ad_shop_promotions (starts_at, ends_at);

-- =========================================================
-- 5. СОБЫТИЯ
--
-- Исторические события намеренно не имеют FK на кампании/поп-апы:
-- удалённая кампания не должна забирать накопленную статистику.
-- =========================================================
CREATE TABLE IF NOT EXISTS ad_events (
  id          bigserial PRIMARY KEY,
  campaign_id uuid,
  popup_id    uuid,
  event_type  text NOT NULL CHECK (event_type IN ('impression', 'click', 'close')),
  slot_id     text,
  device_type text,
  session_id  text,
  user_id     uuid,
  ip_hash     text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ad_events_campaign
  ON ad_events (campaign_id, event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ad_events_popup
  ON ad_events (popup_id, event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ad_events_slot
  ON ad_events (slot_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ad_events_device
  ON ad_events (device_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ad_events_session
  ON ad_events (session_id);
CREATE INDEX IF NOT EXISTS idx_ad_events_created
  ON ad_events (created_at DESC);

-- =========================================================
-- 6. ДЕДУПЛИКАЦИЯ СОБЫТИЙ
--
-- INSERT ... ON CONFLICT DO NOTHING в транзакции: счётчик растёт
-- только при реально новой вставке ключа. Клиентский eventId и есть
-- этот ключ, поэтому повторная отправка (retry) ничего не изменит.
-- =========================================================
CREATE TABLE IF NOT EXISTS ad_event_dedup (
  event_key  text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ad_event_dedup_created
  ON ad_event_dedup (created_at);
