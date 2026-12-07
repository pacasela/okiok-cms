-- =========================================================
-- PARSER SYSTEM (OkiOk / dnr.red import)
-- Tables: parser_settings, parser_logs, imported_listings
-- =========================================================

-- =========================================================
-- 1. PARSER SETTINGS (singleton, id=1)
-- All runtime parameters controlled via admin web-UI.
-- =========================================================
CREATE TABLE IF NOT EXISTS parser_settings (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),

  -- Source
  source_url text NOT NULL DEFAULT 'https://dnr.red',

  -- Which categories on the source site to parse.
  -- JSON array of strings, e.g. ["auto", "nedvizhimost"].
  -- Empty array => parse all categories.
  source_categories jsonb NOT NULL DEFAULT '[]'::jsonb,

  -- City filter on the source (optional). Empty => all cities.
  source_cities jsonb NOT NULL DEFAULT '[]'::jsonb,

  -- Map source category key -> local category_id.
  -- JSON object: { "auto": "<uuid>", "nedvizhimost": "<uuid>" }
  category_mapping jsonb NOT NULL DEFAULT '{}'::jsonb,

  -- Publishing limits
  listings_per_hour int NOT NULL DEFAULT 5 CHECK (listings_per_hour BETWEEN 1 AND 100),
  max_per_day int NOT NULL DEFAULT 50 CHECK (max_per_day BETWEEN 1 AND 5000),

  -- Time window (local server time, HH:MM)
  time_start text NOT NULL DEFAULT '09:00',
  time_end text NOT NULL DEFAULT '21:00',

  -- Random delay between source requests, seconds
  delay_min_sec int NOT NULL DEFAULT 5 CHECK (delay_min_sec >= 1),
  delay_max_sec int NOT NULL DEFAULT 15 CHECK (delay_max_sec >= 1),

  -- Master switch
  is_enabled boolean NOT NULL DEFAULT false,

  -- Status for newly published listings on the local site
  new_listing_status text NOT NULL DEFAULT 'active'
    CHECK (new_listing_status IN ('pending','active')),

  -- Proxy rotation (JSON array of proxy strings, optional)
  proxies jsonb NOT NULL DEFAULT '[]'::jsonb,

  -- CAPTCHA service (optional). Empty disables.
  captcha_service text NOT NULL DEFAULT 'none'
    CHECK (captcha_service IN ('none','2captcha','anti-captcha')),
  captcha_api_key text NOT NULL DEFAULT '',

  -- Runtime state (managed by parser worker, not the admin form)
  status text NOT NULL DEFAULT 'stopped'
    CHECK (status IN ('stopped','running','paused','error')),
  processed_today int NOT NULL DEFAULT 0,
  last_run_at timestamptz,
  last_error text DEFAULT '',
  last_error_at timestamptz,
  current_run_id uuid,

  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Seed the singleton row so the admin form always has something to load.
INSERT INTO parser_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

-- =========================================================
-- 2. PARSER LOGS (append-only audit trail)
-- =========================================================
CREATE TABLE IF NOT EXISTS parser_logs (
  id bigserial PRIMARY KEY,
  level text NOT NULL DEFAULT 'info'
    CHECK (level IN ('info','warn','error','debug')),
  message text NOT NULL,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_parser_logs_created ON parser_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_parser_logs_level ON parser_logs(level);

-- =========================================================
-- 3. IMPORTED LISTINGS
-- Tracks the mapping between source listing and the local
-- listing/account created for it. Prevents duplicates.
-- =========================================================
CREATE TABLE IF NOT EXISTS imported_listings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Deduplication fingerprint built from source (title+phone or url hash)
  fingerprint text UNIQUE NOT NULL,

  -- Original source
  source_url text NOT NULL,
  source_title text NOT NULL DEFAULT '',
  source_phone text DEFAULT '',

  -- Local objects created for this import
  profile_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  listing_id uuid REFERENCES listings(id) ON DELETE SET NULL,

  -- Technical account credentials (login, generated password).
  -- Password stored so operator can log in if needed; kept private.
  generated_email text DEFAULT '',
  generated_password text DEFAULT '',

  status text NOT NULL DEFAULT 'imported'
    CHECK (status IN ('imported','skipped','failed')),
  error text DEFAULT '',

  imported_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_imported_listings_source_url ON imported_listings(source_url);
CREATE INDEX IF NOT EXISTS idx_imported_listings_created ON imported_listings(imported_at DESC);
CREATE INDEX IF NOT EXISTS idx_imported_listings_listing ON imported_listings(listing_id);

-- =========================================================
-- 4. PARSER COMMANDS (queue)
-- Admin web-UI writes "run_once" / "stop" here; the worker polls
-- this table each tick. Keeps the API decoupled from the worker
-- and avoids spawning browsers from the HTTP process.
-- =========================================================
CREATE TABLE IF NOT EXISTS parser_commands (
  id bigserial PRIMARY KEY,
  action text NOT NULL CHECK (action IN ('run_once','stop')),
  requested_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  consumed_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_parser_commands_pending
  ON parser_commands(consumed_at) WHERE consumed_at IS NULL;