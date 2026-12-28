-- =========================================================
-- 133_story_reply_threads.sql — комментарии шопсов: ветки и жалобы
--
-- 1) story_replies.parent_id — ответ на комментарий (вложенность 1 уровень,
--    ответ на ответ склеивается с корнем ветки на сервере). Удаление
--    корневого комментария каскадом удаляет ответы в ветке.
-- 2) Жалоба на комментарий: complaints.story_reply_id + новый
--    target_type = 'story_reply' (для него расширяются CHECK и
--    генерируемая колонка target_id, пересобирается уникальный индекс
--    «один репортёр — одна цель»).
--
-- Зависимых представлений (views) от complaints.target_id нет — проверено
-- на боевой БД, поэтому колонку можно безопасно пересоздать.
-- =========================================================

BEGIN;

-- 1. Ветки комментариев ------------------------------------------------

ALTER TABLE story_replies
  ADD COLUMN IF NOT EXISTS parent_id uuid REFERENCES story_replies(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_story_replies_parent
  ON story_replies (parent_id);

-- 2. Жалобы на комментарии --------------------------------------------

ALTER TABLE complaints
  ADD COLUMN IF NOT EXISTS story_reply_id uuid REFERENCES story_replies(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_complaints_story_reply_id
  ON complaints (story_reply_id);

-- target_type: добавляем 'story_reply' (и сохраняем прежние значения).
ALTER TABLE complaints DROP CONSTRAINT IF EXISTS complaints_target_type_check;
ALTER TABLE complaints
  ADD CONSTRAINT complaints_target_type_check
  CHECK (target_type = ANY (ARRAY[
    'user'::text, 'listing'::text, 'product'::text, 'message'::text,
    'review'::text, 'store'::text, 'auction'::text, 'conversation'::text,
    'story'::text, 'story_reply'::text
  ]));

-- Генерируемая target_id зависит от списка target_type — пересоздаём её
-- с веткой 'story_reply'. DROP COLUMN автоматически удаляет зависимый
-- уникальный индекс complaints_reporter_target_id_unique — создаём заново.
ALTER TABLE complaints DROP COLUMN IF EXISTS target_id;
ALTER TABLE complaints
  ADD COLUMN target_id uuid GENERATED ALWAYS AS (
    CASE target_type
      WHEN 'user' THEN target_user_id
      WHEN 'listing' THEN COALESCE(target_listing_id, listing_id)
      WHEN 'product' THEN COALESCE(target_listing_id, listing_id)
      WHEN 'message' THEN message_id
      WHEN 'store' THEN store_id
      WHEN 'auction' THEN auction_id
      WHEN 'conversation' THEN conversation_id
      WHEN 'story' THEN story_id
      WHEN 'review' THEN review_id
      WHEN 'story_reply' THEN story_reply_id
      ELSE NULL::uuid
    END
  ) STORED;

CREATE UNIQUE INDEX IF NOT EXISTS complaints_reporter_target_id_unique
  ON complaints (reporter_id, target_type, target_id)
  WHERE target_id IS NOT NULL;

COMMIT;
