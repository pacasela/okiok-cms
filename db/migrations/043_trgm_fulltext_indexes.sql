-- =========================================================
-- 043_trgm_fulltext_indexes.sql
--
-- Проблема: поиск по объявлениям использует
--   title ILIKE '%term%' OR description ILIKE '%term%'
-- Паттерн с ведущим % не может использовать обычный btree-индекс,
-- поэтому каждый поиск делает полное сканирование таблицы listings.
--
-- Решение: pg_trgm (триграмный) GIN-индекс, который специально
-- поддерживает ILIKE '%...%' эффективно.
-- =========================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS idx_listings_title_trgm
  ON listings USING gin (title gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_listings_description_trgm
  ON listings USING gin (description gin_trgm_ops);
