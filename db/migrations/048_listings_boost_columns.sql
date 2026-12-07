-- 048_listings_boost_columns.sql
-- Колонки «буст»-услуг (highlight / urgent / bump), которые использовались в
-- server/routes/listings.js и server/routes/userServices.js, но отсутствовали
-- в схеме: из-за этого падали GET /api/listings и GET /api/listings/featured
-- (ошибка "column l.is_highlighted does not exist").
-- Идемпотентно и безопасно для уже работающей БД.

ALTER TABLE listings
  ADD COLUMN IF NOT EXISTS is_highlighted boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS highlighted_until timestamptz,
  ADD COLUMN IF NOT EXISTS is_urgent boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS urgent_until timestamptz,
  ADD COLUMN IF NOT EXISTS promoted_until timestamptz;

CREATE INDEX IF NOT EXISTS idx_listings_highlighted ON listings(is_highlighted);
CREATE INDEX IF NOT EXISTS idx_listings_urgent ON listings(is_urgent);
