-- =========================================================
-- 069_forum_and_roles.sql
-- Форум и гибкие роли команды (schemaVersion 2).
--
-- Таблицы и стартовые данные создаются идемпотентно: migration можно
-- применять повторно (CREATE TABLE IF NOT EXISTS / INSERT ... ON CONFLICT
-- DO NOTHING). Существующие роли и категории не перезаписываются.
-- =========================================================

-- gen_random_uuid() доступен в PostgreSQL 13+ из коробки, но на старых
-- инсталляциях требует pgcrypto. extension проверяется перед созданием.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------
-- Гибкие роли команды и назначения
-- ---------------------------------------------------------

CREATE TABLE IF NOT EXISTS team_roles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        text UNIQUE NOT NULL,
  name        text NOT NULL,
  description text,
  permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_system   boolean NOT NULL DEFAULT true,
  created_at  timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS team_members (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role_id    uuid NOT NULL REFERENCES team_roles(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  scope_type text NOT NULL DEFAULT 'site',
  scope_id   uuid,
  created_at timestamptz DEFAULT now(),
  UNIQUE (role_id, user_id, scope_type, scope_id)
);

CREATE INDEX IF NOT EXISTS idx_team_members_user_id ON team_members (user_id);

-- UNIQUE выше не защищает от дублей с scope_id = NULL (в PostgreSQL NULL'ы
-- в unique-ограничении считаются разными), поэтому добавляем partial index
-- для сайтовых назначений — самый частый случай.
CREATE UNIQUE INDEX IF NOT EXISTS idx_team_members_site_unique
  ON team_members (role_id, user_id)
  WHERE scope_type = 'site' AND scope_id IS NULL;

-- Стартовые роли. Права хранятся в jsonb-массиве; '*' означает полный доступ.
INSERT INTO team_roles (slug, name, description, permissions, is_system)
VALUES
  ('admin', 'Администратор', 'Полный доступ ко всем разделам',
   '["*"]'::jsonb, true),
  ('moderator', 'Модератор', 'Модерация форума и объявлений',
   '["forum.moderate","ads.moderate"]'::jsonb, true),
  ('support', 'Поддержка', 'Ответы в обращениях пользователей',
   '["support.reply"]'::jsonb, true),
  ('manager', 'Менеджер', 'Просмотр пользователей и объявлений',
   '["users.view","ads.view"]'::jsonb, true),
  ('content', 'Контент-редактор', 'Редактирование контента',
   '["content.edit"]'::jsonb, true)
ON CONFLICT (slug) DO NOTHING;

-- ---------------------------------------------------------
-- Форум
-- ---------------------------------------------------------

CREATE TABLE IF NOT EXISTS forum_categories (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        text UNIQUE NOT NULL,
  name        text NOT NULL,
  description text,
  icon        text DEFAULT 'MessageSquare',
  sort_order  int DEFAULT 0,
  is_active   boolean DEFAULT true,
  created_at  timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS forum_topics (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id uuid NOT NULL REFERENCES forum_categories(id) ON DELETE CASCADE,
  author_id  uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  title      text NOT NULL CHECK (length(title) between 3 and 200),
  is_pinned  boolean DEFAULT false,
  is_closed  boolean DEFAULT false,
  views      int DEFAULT 0,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS forum_posts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  topic_id   uuid NOT NULL REFERENCES forum_topics(id) ON DELETE CASCADE,
  author_id  uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  body       text NOT NULL CHECK (length(body) between 1 and 10000),
  is_first   boolean DEFAULT false,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_forum_topics_category_created
  ON forum_topics (category_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_forum_topics_author
  ON forum_topics (author_id);
CREATE INDEX IF NOT EXISTS idx_forum_posts_topic_created
  ON forum_posts (topic_id, created_at);
CREATE INDEX IF NOT EXISTS idx_forum_posts_author
  ON forum_posts (author_id);

-- Примерка сортировки last_post_at в ленте: отдельный индекс по дате
-- ответов не нужен (выборка идёт по topic_id), но индекс по автору темы
-- используется в профиле пользователя.

-- Стартовые разделы форума ( только если ещё не созданы ).
INSERT INTO forum_categories (slug, name, description, icon, sort_order, is_active)
VALUES
  ('questions', 'Вопросы и ответы', 'Задавайте вопросы и помогайте другим участникам',
   'HelpCircle', 10, true),
  ('ideas', 'Идеи и предложения', 'Предлагайте улучшения и обсуждайте их',
   'Lightbulb', 20, true),
  ('announcements', 'Новости', 'Новости и объявления администрации',
   'Megaphone', 30, true),
  ('guides', 'Руководства', 'Полезные инструкции и советы',
   'BookOpen', 40, true),
  ('free', 'Свободное общение', 'Общение на любые темы',
   'MessageCircle', 50, true)
ON CONFLICT (slug) DO NOTHING;

-- Обновляем updated_at темы при появлении нового ответа.
-- Триггер пересоздаётся при каждом применении миграции (идемпотентно).
CREATE OR REPLACE FUNCTION forum_touch_topic_updated_at()
RETURNS trigger AS $$
BEGIN
  UPDATE forum_topics SET updated_at = now() WHERE id = NEW.topic_id;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS forum_posts_touch_topic ON forum_posts;
CREATE TRIGGER forum_posts_touch_topic
  AFTER INSERT ON forum_posts
  FOR EACH ROW
  EXECUTE FUNCTION forum_touch_topic_updated_at();
