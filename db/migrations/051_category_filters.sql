-- =========================================================
-- 051_category_filters.sql — фильтры категорий
--
-- Раньше колонка categories.filters (jsonb) была пуста у всех категорий и
-- нигде в интерфейсе не читалась: у объявлений под фильтры не было ни
-- одного поля, кроме listings.condition. Из-за этого в подборе нельзя было
-- отфильтровать «2-комнатную квартиру до 60 м²» или «авто до 2018 года».
--
-- Схема:
--   category_filters      — описание фильтра для категории (тип, варианты,
--                           единица, обязательность, показывать ли в подборе);
--   listing_filter_values — значения конкретного объявления (EAV).
--
-- Фильтры описываются per-category: одинаковый ключ у разных категорий —
-- разные строки. Это проще для админки и для запросов подбора
-- (нет лишнего JOIN на «родительские» фильтры).
--
-- Значения в listing_filter_values хранятся в двух колонках:
--   value_text   — для select/multiselect/checkbox (код варианта);
--   value_number — для number/range (чтобы индексировать и сравнивать).
-- =========================================================

CREATE TABLE IF NOT EXISTS category_filters (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id  UUID NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  key          TEXT NOT NULL,              -- машинное имя: rooms, brand, year...
  label        TEXT NOT NULL,              -- подпись для интерфейса: «Комнат»
  type         TEXT NOT NULL DEFAULT 'select'
                 CHECK (type IN ('select','multiselect','number','range','checkbox')),
  options      JSONB NOT NULL DEFAULT '[]'::jsonb, -- [{value,label}] для select/multiselect
  unit         TEXT,                       -- м², км, ₽, л.с.
  placeholder  TEXT,
  min_value    NUMERIC,                    -- границы для number/range
  max_value    NUMERIC,
  is_required  BOOLEAN NOT NULL DEFAULT false,  -- обязателен в форме объявления
  is_filterable BOOLEAN NOT NULL DEFAULT true,  -- показывать в подборе
  sort_order   INTEGER NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (category_id, key)
);

CREATE INDEX IF NOT EXISTS idx_category_filters_category
  ON category_filters (category_id, sort_order);

CREATE TABLE IF NOT EXISTS listing_filter_values (
  listing_id   UUID NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  filter_id    UUID NOT NULL REFERENCES category_filters(id) ON DELETE CASCADE,
  value_text   TEXT,
  value_number NUMERIC,
  PRIMARY KEY (listing_id, filter_id),
  CHECK (value_text IS NOT NULL OR value_number IS NOT NULL)
);

-- Индексы под подбор: «все объявления, у которых rooms = 2».
CREATE INDEX IF NOT EXISTS idx_lfv_filter_text
  ON listing_filter_values (filter_id, value_text) WHERE value_text IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_lfv_filter_number
  ON listing_filter_values (filter_id, value_number) WHERE value_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_lfv_listing
  ON listing_filter_values (listing_id);

-- Автообновление updated_at у фильтра при изменении.
CREATE OR REPLACE FUNCTION touch_category_filters_updated_at() RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_category_filters_updated_at ON category_filters;
CREATE TRIGGER trg_category_filters_updated_at
  BEFORE UPDATE ON category_filters
  FOR EACH ROW EXECUTE FUNCTION touch_category_filters_updated_at();