-- =========================================================
-- 054_listing_filter_values_multiselect.sql
--
-- В 051 первичным ключом был (listing_id, filter_id) — это физически не
-- позволяло хранить мультивыборные фильтры («Мебель и техника: холодильник
-- И стиральная машина»: две строки на один фильтр не влезали).
--
-- Меняем на суррогатный id + уникальность по самому значению, чтобы
-- повторная отправка формы не плодила дубли, а разные значения жили рядом.
-- =========================================================

ALTER TABLE listing_filter_values
  DROP CONSTRAINT IF EXISTS listing_filter_values_pkey;

ALTER TABLE listing_filter_values
  ADD COLUMN IF NOT EXISTS id uuid DEFAULT gen_random_uuid();

UPDATE listing_filter_values SET id = gen_random_uuid() WHERE id IS NULL;

ALTER TABLE listing_filter_values
  ALTER COLUMN id SET NOT NULL;

ALTER TABLE listing_filter_values
  ADD PRIMARY KEY (id);

-- Значения NULL в уникальном индексе Postgres не считает равными,
-- поэтому приводим их к «пустым» через COALESCE.
DROP INDEX IF EXISTS uq_lfv_unique_value;
CREATE UNIQUE INDEX uq_lfv_unique_value
  ON listing_filter_values (listing_id, filter_id,
                            COALESCE(value_text, ''),
                            COALESCE(value_number, -1));

-- Индексы под подбор остаются, но пересоздаём их под новую структуру.
DROP INDEX IF EXISTS idx_lfv_filter_text;
DROP INDEX IF EXISTS idx_lfv_filter_number;
DROP INDEX IF EXISTS idx_lfv_listing;

CREATE INDEX idx_lfv_filter_text
  ON listing_filter_values (filter_id, value_text) WHERE value_text IS NOT NULL;
CREATE INDEX idx_lfv_filter_number
  ON listing_filter_values (filter_id, value_number) WHERE value_number IS NOT NULL;
CREATE INDEX idx_lfv_listing
  ON listing_filter_values (listing_id);