-- =========================================================
-- 076_scenario_architecture.sql
--
-- Этап 1: универсальная архитектура сценариев публикации.
--
-- Ничего не удаляется и не перезаписывается:
--   * category_filters / listing_filter_values остаются единым реестром
--     характеристик — добавляются только метаданные сценария;
--   * старые объявления продолжают работать без scenario_id;
--   * если таблиц сценариев нет или в них нет активной записи,
--     /api/classification/categories/:id/schema возвращает legacy-сценарий
--     с прежними шестью шагами.
--
-- Новые сущности:
--   * publication_scenarios — версионируемые сценарии категорий;
--   * category_photo_rules  — категорийные рекомендации по фотографиям.
-- =========================================================

-- ---------------------------------------------------------
-- 1. Сценарии публикации
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS publication_scenarios (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id         UUID NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  scenario_key        TEXT NOT NULL,
  version             INTEGER NOT NULL DEFAULT 1,
  status              TEXT NOT NULL DEFAULT 'draft'
                        CHECK (status IN ('draft', 'active', 'archived')),
  title               TEXT NOT NULL DEFAULT '',
  description         TEXT NOT NULL DEFAULT '',
  extends_scenario_id UUID REFERENCES publication_scenarios(id) ON DELETE SET NULL,
  inherit_parent      BOOLEAN NOT NULL DEFAULT true,
  is_default          BOOLEAN NOT NULL DEFAULT false,
  config              JSONB NOT NULL DEFAULT '{}'::jsonb,
  published_at        TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_publication_scenario_version
  ON publication_scenarios (category_id, scenario_key, version);
CREATE UNIQUE INDEX IF NOT EXISTS uq_publication_scenario_default_active
  ON publication_scenarios (category_id) WHERE status = 'active' AND is_default;
CREATE INDEX IF NOT EXISTS idx_publication_scenario_lookup
  ON publication_scenarios (category_id, status, version DESC);
CREATE INDEX IF NOT EXISTS idx_publication_scenario_parent
  ON publication_scenarios (extends_scenario_id) WHERE extends_scenario_id IS NOT NULL;

-- ---------------------------------------------------------
-- 2. Рекомендации по фотографиям сценария
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS category_photo_rules (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scenario_id  UUID NOT NULL REFERENCES publication_scenarios(id) ON DELETE CASCADE,
  rule_key     TEXT NOT NULL,
  title        TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  tip          TEXT NOT NULL DEFAULT '',
  is_required  BOOLEAN NOT NULL DEFAULT false,
  is_primary   BOOLEAN NOT NULL DEFAULT false,
  min_count    INTEGER NOT NULL DEFAULT 0,
  max_count    INTEGER NOT NULL DEFAULT 1,
  sort_order   INTEGER NOT NULL DEFAULT 0,
  is_archived  BOOLEAN NOT NULL DEFAULT false,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_photo_rule_key
  ON category_photo_rules (scenario_id, rule_key);
CREATE INDEX IF NOT EXISTS idx_photo_rule_order
  ON category_photo_rules (scenario_id, sort_order, title) WHERE is_archived = false;

-- ---------------------------------------------------------
-- 3. Расширение единого реестра характеристик
-- ---------------------------------------------------------
ALTER TABLE category_filters
  ADD COLUMN IF NOT EXISTS field_group TEXT,
  ADD COLUMN IF NOT EXISTS step_id TEXT,
  ADD COLUMN IF NOT EXISTS preview_slot TEXT,
  ADD COLUMN IF NOT EXISTS card_priority INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS show_in_preview BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS visibility_condition JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS validation_rules JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS default_value JSONB,
  ADD COLUMN IF NOT EXISTS scenario_key TEXT;

-- Новые типы полей: переключатель, адрес, координаты. CHECK пересоздаётся,
-- потому что старый жёстко ограничивал список допустимых типов.
ALTER TABLE category_filters DROP CONSTRAINT IF EXISTS category_filters_type_check;
ALTER TABLE category_filters
  ADD CONSTRAINT category_filters_type_check
  CHECK (type IN ('select','multiselect','number','range','checkbox','text',
                  'date','dictionary','color','vin','state_number',
                  'switch','address','coordinates'));

CREATE INDEX IF NOT EXISTS idx_category_filters_step
  ON category_filters (category_id, step_id, field_group, sort_order)
  WHERE is_archived = false;
CREATE INDEX IF NOT EXISTS idx_category_filters_card
  ON category_filters (category_id, card_priority DESC)
  WHERE show_in_card = true AND is_archived = false;

-- ---------------------------------------------------------
-- 4. Сценарные метаданные объявления
-- ---------------------------------------------------------
ALTER TABLE listings
  ADD COLUMN IF NOT EXISTS scenario_id UUID REFERENCES publication_scenarios(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS scenario_key TEXT,
  ADD COLUMN IF NOT EXISTS scenario_version INTEGER;

CREATE INDEX IF NOT EXISTS idx_listings_scenario
  ON listings (scenario_key, scenario_version) WHERE scenario_key IS NOT NULL;

-- ---------------------------------------------------------
-- 5. Обновление представление админского обзора
--    (старое представление не использовалось, добавляем только новые
--    счётчики через отдельный запрос на стороне API — здесь изменений нет).
-- ---------------------------------------------------------
