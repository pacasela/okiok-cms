-- =========================================================
-- 017_user_stories.sql — Этап 2: личные сторис пользователей
--
-- Добавляет таблицу user_stories (личные сторис, image/video) и
-- таблицу story_views (уникальные просмотры) — единая таблица
-- просмотров для company_stories и user_stories через две nullable-FK.
--
-- Всё идемпотентно и безопасно для live-БД.
-- =========================================================

-- ---------------------------------------------------------
-- 1. USER STORIES — личные сторис
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_stories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  media_url text NOT NULL,
  media_type text NOT NULL DEFAULT 'image'
    CHECK (media_type IN ('image','video')),
  caption text DEFAULT '',
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  is_active boolean NOT NULL DEFAULT true,
  views int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_stories_user ON user_stories(user_id);
CREATE INDEX IF NOT EXISTS idx_user_stories_active ON user_stories(user_id, is_active, expires_at);

-- ---------------------------------------------------------
-- 2. STORY VIEWS — уникальные просмотры (company/user сторис)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS story_views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_story_id uuid REFERENCES company_stories(id) ON DELETE CASCADE,
  user_story_id uuid REFERENCES user_stories(id) ON DELETE CASCADE,
  viewer_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  viewed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_story_id, viewer_id),
  UNIQUE (user_story_id, viewer_id)
);

CREATE INDEX IF NOT EXISTS idx_story_views_company ON story_views(company_story_id);
CREATE INDEX IF NOT EXISTS idx_story_views_user ON story_views(user_story_id);
CREATE INDEX IF NOT EXISTS idx_story_views_viewer ON story_views(viewer_id);

-- ---------------------------------------------------------
-- 3. ФУНКЦИЯ инкремента просмотров личной сторис
--    (аналог существующей increment_story_views для company_stories)
-- ---------------------------------------------------------
CREATE OR REPLACE FUNCTION increment_user_story_views(p_story_id uuid)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE user_stories
  SET views = views + 1
  WHERE id = p_story_id;
END;
$$;