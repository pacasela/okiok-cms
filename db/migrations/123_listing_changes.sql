-- 123: История изменений объявления (цена, статус).
-- Видна владельцу и администратору; чистится каскадом вместе с объявлением.
CREATE TABLE IF NOT EXISTS listing_changes (
  id bigserial PRIMARY KEY,
  listing_id uuid NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  action text NOT NULL,
  old_value jsonb,
  new_value jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_listing_changes_listing
  ON listing_changes(listing_id, created_at DESC);
