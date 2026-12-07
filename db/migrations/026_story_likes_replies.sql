-- Migration 026: Story likes and replies
CREATE TABLE IF NOT EXISTS story_likes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  user_story_id uuid REFERENCES user_stories(id) ON DELETE CASCADE,
  company_story_id uuid REFERENCES company_stories(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id, user_story_id),
  UNIQUE(user_id, company_story_id),
  CHECK (
    (user_story_id IS NOT NULL AND company_story_id IS NULL) OR
    (user_story_id IS NULL AND company_story_id IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS story_replies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  user_story_id uuid REFERENCES user_stories(id) ON DELETE CASCADE,
  company_story_id uuid REFERENCES company_stories(id) ON DELETE CASCADE,
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (user_story_id IS NOT NULL AND company_story_id IS NULL) OR
    (user_story_id IS NULL AND company_story_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_story_likes_user_story ON story_likes(user_story_id);
CREATE INDEX IF NOT EXISTS idx_story_likes_company_story ON story_likes(company_story_id);
CREATE INDEX IF NOT EXISTS idx_story_replies_user_story ON story_replies(user_story_id);
CREATE INDEX IF NOT EXISTS idx_story_replies_company_story ON story_replies(company_story_id);
