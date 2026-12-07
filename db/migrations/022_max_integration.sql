-- 022: MAX messenger integration (VK MAX)
-- Adds max_bot_token and max_admin_chat_id to site_settings.
-- Creates max_accounts table (analogous to telegram_accounts).

-- Add MAX columns to site_settings
ALTER TABLE site_settings
  ADD COLUMN IF NOT EXISTS max_bot_token text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS max_admin_chat_id text NOT NULL DEFAULT '';

-- MAX accounts table — links a MAX user to an okiok profile
CREATE TABLE IF NOT EXISTS max_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  max_user_id bigint NOT NULL,
  max_username text,
  max_first_name text,
  max_chat_id text NOT NULL,
  is_primary boolean NOT NULL DEFAULT false,
  linked_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (max_user_id),
  UNIQUE (max_chat_id)
);

-- Index for fast lookup
CREATE INDEX IF NOT EXISTS idx_max_accounts_profile_id ON max_accounts (profile_id);
CREATE INDEX IF NOT EXISTS idx_max_accounts_chat_id ON max_accounts (max_chat_id);

-- Grant permissions to board_user
ALTER TABLE max_accounts OWNER TO board_user;
GRANT ALL PRIVILEGES ON TABLE max_accounts TO board_user;

-- Add MAX notification settings columns
ALTER TABLE notification_settings
  ADD COLUMN IF NOT EXISTS max_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS max_chat_id text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS max_categories jsonb NOT NULL DEFAULT '{}';

-- Grant notification_settings permissions
GRANT ALL PRIVILEGES ON TABLE notification_settings TO board_user;
