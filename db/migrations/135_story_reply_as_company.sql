-- =========================================================
-- 135_story_reply_as_company.sql — комментарии от лица компании
--
-- story_replies.company_id — компания, от имени которой оставлен
-- комментарий/ответ. user_id остаётся фактическим автором (его
-- проверяем при редактировании/удалении), а в ленте показываем
-- название и логотип компании с бейджем «Магазин».
--
-- reply_to_company_id — компания-адресат ответа: нужна для подписи
-- «в ответ …», когда отвечают на комментарий магазина (иначе подпись
-- показывала бы имя сотрудника, а не магазина).
-- =========================================================

BEGIN;

ALTER TABLE story_replies
  ADD COLUMN IF NOT EXISTS company_id uuid REFERENCES companies(id) ON DELETE SET NULL;

ALTER TABLE story_replies
  ADD COLUMN IF NOT EXISTS reply_to_company_id uuid REFERENCES companies(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_story_replies_company
  ON story_replies (company_id);

CREATE INDEX IF NOT EXISTS idx_story_replies_reply_to_company
  ON story_replies (reply_to_company_id);

COMMIT;
