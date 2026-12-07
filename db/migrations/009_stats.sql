-- =========================================================
-- 009_stats.sql — Statistics & Dashboard support
--
-- Adds to sessions a last_seen column (for "who is online"),
-- and creates complaints / reviews tables for the admin stats
-- dashboard. All additive/idempotent (safe on a live DB).
-- =========================================================

-- ---------------------------------------------------------
-- 1. SESSIONS: last_seen (last activity timestamp)
--    Updated by the auth middleware on each authed request.
-- ---------------------------------------------------------
ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS last_seen timestamptz;
CREATE INDEX IF NOT EXISTS idx_sessions_last_seen ON sessions(last_seen);

-- ---------------------------------------------------------
-- 2. COMPLAINTS — users can report a user / listing
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS complaints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_user_id uuid REFERENCES profiles(id) ON DELETE CASCADE,
  reporter_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  listing_id uuid REFERENCES listings(id) ON DELETE SET NULL,
  reason text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','resolved')),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid REFERENCES profiles(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_complaints_status ON complaints(status);
CREATE INDEX IF NOT EXISTS idx_complaints_target ON complaints(target_user_id);
CREATE INDEX IF NOT EXISTS idx_complaints_reporter ON complaints(reporter_id);
CREATE INDEX IF NOT EXISTS idx_complaints_listing ON complaints(listing_id);
CREATE INDEX IF NOT EXISTS idx_complaints_created ON complaints(created_at DESC);

-- ---------------------------------------------------------
-- 3. REVIEWS — buyer feedback after a completed order
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid REFERENCES orders(id) ON DELETE CASCADE,
  reviewer_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  target_user_id uuid REFERENCES profiles(id) ON DELETE CASCADE,
  rating int NOT NULL DEFAULT 5 CHECK (rating BETWEEN 1 AND 5),
  comment text DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_reviews_order ON reviews(order_id);
CREATE INDEX IF NOT EXISTS idx_reviews_reviewer ON reviews(reviewer_id);
CREATE INDEX IF NOT EXISTS idx_reviews_target ON reviews(target_user_id);
CREATE INDEX IF NOT EXISTS idx_reviews_created ON reviews(created_at DESC);