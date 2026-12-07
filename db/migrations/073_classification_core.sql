-- =========================================================
-- 073_classification_core.sql
--
-- Единая модель классификации OkiOk. Ничего не удаляется: старые
-- category_filters/listing_filter_values остаются рабочими и просто
-- расширяются. Новые сущности:
--   * categories.path/depth/levels/is_archived — произвольная вложенность
--     и настройка уровней классификации конкретной категории;
--   * catalog_dicts / catalog_dict_items — справочники со стабильными ID,
--     иерархией (марка → модель → поколение → модификация) и архивированием;
--   * расширенные category_filters — один реестр характеристик для мастера,
--     каталога, фильтров, карточки и админки;
--   * расширенные listing_filter_values — диапазоны, булевы значения,
--     связи со справочниками;
--   * listing_sensitive_values — зашифрованные VIN/госномер;
--   * listing_drafts, listing_media, listing_moderation_events.
-- =========================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------
-- 1. Категории: материализованный путь, глубина, уровни, архив
-- ---------------------------------------------------------
ALTER TABLE categories
  ADD COLUMN IF NOT EXISTS path TEXT,
  ADD COLUMN IF NOT EXISTS depth INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS levels JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- Путь содержит UUID через '/': '/root/child/leaf/'. Префиксный LIKE
-- позволяет одним индексом находить всё поддерево категории.
WITH RECURSIVE tree AS (
  SELECT id, 1 AS depth, '/' || id::text || '/' AS path
  FROM categories
  WHERE parent_id IS NULL
  UNION ALL
  SELECT c.id, t.depth + 1, t.path || c.id::text || '/'
  FROM categories c
  JOIN tree t ON c.parent_id = t.id
)
UPDATE categories c
SET path = t.path, depth = t.depth
FROM tree t
WHERE c.id = t.id;

CREATE INDEX IF NOT EXISTS idx_categories_path ON categories (path text_pattern_ops);
CREATE INDEX IF NOT EXISTS idx_categories_archived ON categories (is_archived, parent_id);

CREATE OR REPLACE FUNCTION categories_sync_path() RETURNS TRIGGER AS $$
DECLARE
  parent_path TEXT;
  parent_depth INTEGER;
BEGIN
  IF NEW.parent_id IS NULL THEN
    NEW.path := '/' || NEW.id::text || '/';
    NEW.depth := 1;
  ELSE
    SELECT c.path, c.depth INTO parent_path, parent_depth
    FROM categories c WHERE c.id = NEW.parent_id;
    IF parent_path IS NULL THEN
      RAISE EXCEPTION 'Родительская категория % не найдена', NEW.parent_id;
    END IF;
    NEW.path := parent_path || NEW.id::text || '/';
    NEW.depth := parent_depth + 1;
  END IF;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_categories_sync_path ON categories;
CREATE TRIGGER trg_categories_sync_path
  BEFORE INSERT OR UPDATE OF parent_id ON categories
  FOR EACH ROW EXECUTE FUNCTION categories_sync_path();

-- ---------------------------------------------------------
-- 2. Справочники
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS catalog_dicts (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key           TEXT NOT NULL,
  name          TEXT NOT NULL,
  entity_kind   TEXT NOT NULL DEFAULT 'custom',
  category_id   UUID REFERENCES categories(id) ON DELETE CASCADE,
  is_global     BOOLEAN NOT NULL DEFAULT false,
  is_archived   BOOLEAN NOT NULL DEFAULT false,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  description   TEXT NOT NULL DEFAULT '',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_catalog_dicts_global_key
  ON catalog_dicts (key) WHERE category_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_catalog_dicts_category_key
  ON catalog_dicts (category_id, key) WHERE category_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_catalog_dicts_kind ON catalog_dicts (entity_kind, is_archived);

CREATE TABLE IF NOT EXISTS catalog_dict_items (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dict_id      UUID NOT NULL REFERENCES catalog_dicts(id) ON DELETE CASCADE,
  parent_id    UUID REFERENCES catalog_dict_items(id) ON DELETE RESTRICT,
  name         TEXT NOT NULL,
  slug         TEXT NOT NULL,
  code         TEXT,
  aliases      JSONB NOT NULL DEFAULT '[]'::jsonb,
  meta         JSONB NOT NULL DEFAULT '{}'::jsonb,
  sort_order   INTEGER NOT NULL DEFAULT 0,
  is_archived  BOOLEAN NOT NULL DEFAULT false,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_catalog_dict_items_slug
  ON catalog_dict_items (dict_id, slug);
CREATE UNIQUE INDEX IF NOT EXISTS uq_catalog_dict_items_code
  ON catalog_dict_items (dict_id, code) WHERE code IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_catalog_dict_items_tree
  ON catalog_dict_items (dict_id, parent_id, sort_order, name);
CREATE INDEX IF NOT EXISTS idx_catalog_dict_items_parent
  ON catalog_dict_items (parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_catalog_dict_items_name_trgm
  ON catalog_dict_items USING gin (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_catalog_dict_items_aliases
  ON catalog_dict_items USING gin (aliases jsonb_path_ops);

-- Защита от циклов в иерархии справочника.
CREATE OR REPLACE FUNCTION catalog_dict_items_no_cycle() RETURNS TRIGGER AS $$
BEGIN
  IF NEW.parent_id IS NOT NULL THEN
    IF NEW.parent_id = NEW.id THEN
      RAISE EXCEPTION 'Элемент справочника не может быть своим родителем';
    END IF;
    IF EXISTS (
      WITH RECURSIVE up AS (
        SELECT id, parent_id FROM catalog_dict_items WHERE id = NEW.parent_id
        UNION ALL
        SELECT i.id, i.parent_id FROM catalog_dict_items i JOIN up ON i.id = up.parent_id
      )
      SELECT 1 FROM up WHERE id = NEW.id
    ) THEN
      RAISE EXCEPTION 'Обнаружен цикл в иерархии справочника';
    END IF;
  END IF;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_catalog_dict_items_no_cycle ON catalog_dict_items;
CREATE TRIGGER trg_catalog_dict_items_no_cycle
  BEFORE INSERT OR UPDATE OF parent_id ON catalog_dict_items
  FOR EACH ROW EXECUTE FUNCTION catalog_dict_items_no_cycle();

-- ---------------------------------------------------------
-- 3. category_filters → единый реестр характеристик
-- ---------------------------------------------------------
DO $$
DECLARE cname TEXT;
BEGIN
  FOR cname IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'category_filters'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%type%'
  LOOP
    EXECUTE format('ALTER TABLE category_filters DROP CONSTRAINT %I', cname);
  END LOOP;
END $$;

ALTER TABLE category_filters
  ADD COLUMN IF NOT EXISTS dict_id UUID REFERENCES catalog_dicts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS show_in_form BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_in_card BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS is_sortable BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS depends_on JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS sensitive_kind TEXT,
  ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'category',
  ADD COLUMN IF NOT EXISTS is_system BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE category_filters
  ADD CONSTRAINT category_filters_type_check
  CHECK (type IN ('select','multiselect','number','range','checkbox','text',
                  'date','dictionary','color','vin','state_number'));

ALTER TABLE category_filters
  ADD CONSTRAINT category_filters_sensitive_kind_check
  CHECK (sensitive_kind IS NULL OR sensitive_kind = type);

ALTER TABLE category_filters
  ADD CONSTRAINT category_filters_scope_check
  CHECK (scope IN ('category','subtree'));

CREATE INDEX IF NOT EXISTS idx_category_filters_dict ON category_filters (dict_id) WHERE dict_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_category_filters_active
  ON category_filters (category_id, sort_order) WHERE is_archived = false;

-- ---------------------------------------------------------
-- 4. Значения объявлений: справочники, диапазоны, булевы
-- ---------------------------------------------------------
ALTER TABLE listing_filter_values
  ADD COLUMN IF NOT EXISTS dict_item_id UUID REFERENCES catalog_dict_items(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS value_min NUMERIC,
  ADD COLUMN IF NOT EXISTS value_max NUMERIC,
  ADD COLUMN IF NOT EXISTS value_boolean BOOLEAN;

ALTER TABLE listing_filter_values
  DROP CONSTRAINT IF EXISTS listing_filter_values_check;
ALTER TABLE listing_filter_values
  ADD CONSTRAINT listing_filter_values_has_value CHECK (
    value_text IS NOT NULL OR value_number IS NOT NULL OR dict_item_id IS NOT NULL
    OR value_min IS NOT NULL OR value_max IS NOT NULL OR value_boolean IS NOT NULL
  );

CREATE INDEX IF NOT EXISTS idx_lfv_dict_item
  ON listing_filter_values (filter_id, dict_item_id) WHERE dict_item_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_lfv_range
  ON listing_filter_values (filter_id, value_min, value_max)
  WHERE value_min IS NOT NULL OR value_max IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_lfv_bool
  ON listing_filter_values (filter_id, value_boolean) WHERE value_boolean IS NOT NULL;

-- ---------------------------------------------------------
-- 5. Защищённые поля VIN / госномер
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS listing_sensitive_values (
  listing_id   UUID NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  attribute_id UUID NOT NULL REFERENCES category_filters(id) ON DELETE CASCADE,
  cipher       BYTEA NOT NULL,
  digest       TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (listing_id, attribute_id)
);
CREATE INDEX IF NOT EXISTS idx_listing_sensitive_digest
  ON listing_sensitive_values (attribute_id, digest);

-- ---------------------------------------------------------
-- 6. Черновики, медиа, история модерации
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS listing_drafts (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  company_id  UUID,
  listing_id  UUID REFERENCES listings(id) ON DELETE CASCADE,
  payload     JSONB NOT NULL DEFAULT '{}'::jsonb,
  step        TEXT NOT NULL DEFAULT 'category',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_listing_draft_new
  ON listing_drafts (user_id) WHERE listing_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_listing_draft_edit
  ON listing_drafts (user_id, listing_id) WHERE listing_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS listing_media (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id  UUID NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('image','video')),
  url         TEXT NOT NULL,
  provider    TEXT NOT NULL DEFAULT '',
  poster      TEXT NOT NULL DEFAULT '',
  mime_type   TEXT NOT NULL DEFAULT '',
  size_bytes  BIGINT,
  duration    INTEGER,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (listing_id, url)
);
CREATE INDEX IF NOT EXISTS idx_listing_media_order ON listing_media (listing_id, kind, sort_order);

CREATE TABLE IF NOT EXISTS listing_moderation_events (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id  UUID NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status   TEXT NOT NULL,
  actor_id    UUID,
  reason      TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_moderation_events_listing
  ON listing_moderation_events (listing_id, created_at DESC);
