-- Жалобы: уникальность цели для любых типов, а не только user.
-- Существующий индекс 078 включает target_user_id, который NULL для
-- listing/message/store/auction/conversation, поэтому PostgreSQL не
-- предотвращает повторные жалобы на эти цели.
-- target_id — generated column, хранящая id конкретной цели, подходит для
-- частичного уникального индекса.

DELETE FROM public.complaints a
 USING public.complaints b
 WHERE a.id > b.id
   AND a.reporter_id = b.reporter_id
   AND a.target_type = b.target_type
   AND a.target_id = b.target_id
   AND a.target_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS complaints_reporter_target_id_unique
  ON public.complaints (reporter_id, target_type, target_id)
  WHERE target_id IS NOT NULL;
