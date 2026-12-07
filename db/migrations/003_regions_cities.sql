-- =========================================================
-- REGIONS & CITIES
-- Hierarchical geography: region -> cities.
-- Used by the admin panel to manage geography and by the
-- parser to ensure listings are published to the correct city.
-- =========================================================

CREATE TABLE IF NOT EXISTS regions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text UNIQUE NOT NULL,
  sort_order int NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id uuid NOT NULL REFERENCES regions(id) ON DELETE CASCADE,
  name text NOT NULL,
  slug text UNIQUE NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(region_id, name)
);
CREATE INDEX IF NOT EXISTS idx_cities_region ON cities(region_id);

-- Parser: per-city source->local mapping + city whitelist for publishing.
-- source_cities filter determines which source listings to import.
-- city_publish_filter maps a source city string -> local city_id so a listing
-- from source city X is only published into its matching local city.
ALTER TABLE parser_settings
  ADD COLUMN IF NOT EXISTS city_publish_filter jsonb NOT NULL DEFAULT '{}'::jsonb;