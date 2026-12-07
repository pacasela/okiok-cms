-- ---------------------------------------------------------------------------
-- 067: автор публикации в компании
--
-- В company_posts / company_stories не было автора: лента активности
-- показывала владельца компании для всех записей, даже если их опубликовал
-- модератор. Добавляем author_id (nullable — старые записи остаются за
-- владельцем через COALESCE в запросе активности).
-- ---------------------------------------------------------------------------

ALTER TABLE company_posts
  ADD COLUMN IF NOT EXISTS author_id uuid REFERENCES profiles(id) ON DELETE SET NULL;

ALTER TABLE company_stories
  ADD COLUMN IF NOT EXISTS author_id uuid REFERENCES profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_company_posts_author ON company_posts (author_id);
CREATE INDEX IF NOT EXISTS idx_company_stories_author ON company_stories (author_id);
