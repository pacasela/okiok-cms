-- =========================================================
-- 134_story_reply_to.sql — адресат ответа в ветке комментариев
--
-- Комментарии шопсов плоские с parent_id (вложенность 1 уровень):
-- ответ на ответ прикрепляется к корню ветки. Чтобы подпись
-- «в ответ Имя» показывала автора именно того комментария, на
-- который ответили (а не автора корня), храним reply_to_user_id.
-- Уведомление об ответе уходит автору комментария, на который
-- ответили. Старые строки: reply_to_user_id IS NULL — клиент/сервер
-- подставляет автора корня ветки (прежнее поведение).
-- =========================================================

BEGIN;

ALTER TABLE story_replies
  ADD COLUMN IF NOT EXISTS reply_to_user_id uuid REFERENCES profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_story_replies_reply_to_user
  ON story_replies (reply_to_user_id);

COMMIT;
