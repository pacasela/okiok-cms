-- 034: Extend complaints table + add ban audit to profiles

-- Add target_type and extra references to complaints
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS target_type text NOT NULL DEFAULT 'user'
  CHECK (target_type IN ('user','listing','message','review','store','auction','conversation'));
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS message_id uuid;
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS store_id uuid REFERENCES companies(id) ON DELETE SET NULL;
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS auction_id uuid;
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS conversation_id uuid;
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS target_listing_id uuid REFERENCES listings(id) ON DELETE SET NULL;
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS moderator_comment text DEFAULT '';

-- Indexes for new columns
CREATE INDEX IF NOT EXISTS idx_complaints_target_type ON complaints(target_type);
CREATE INDEX IF NOT EXISTS idx_complaints_conversation_id ON complaints(conversation_id);

-- Ban audit columns on profiles
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS blocked_at timestamptz;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS blocked_by uuid REFERENCES profiles(id) ON DELETE SET NULL;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS blocked_reason text DEFAULT '';
