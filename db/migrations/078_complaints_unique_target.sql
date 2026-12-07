-- M-10: не более одной жалобы от reporter_id на одну цель.
--
-- В complaints есть target_type, но нет target_id — он вычисляется из
-- type-специфичных колонок. Добавляем вычисляемую (STORED) проекцию target_id
-- и уникальное ограничение на (reporter_id, target_user_id, target_type, target_id).
--
-- ROLLBACK:
--   ALTER TABLE public.complaints DROP CONSTRAINT IF EXISTS complaints_reporter_target_unique;
--   ALTER TABLE public.complaints DROP COLUMN IF EXISTS target_id;

ALTER TABLE public.complaints
  ADD COLUMN IF NOT EXISTS target_id uuid GENERATED ALWAYS AS (
    CASE target_type
      WHEN 'user' THEN target_user_id
      WHEN 'listing' THEN COALESCE(target_listing_id, listing_id)
      WHEN 'message' THEN message_id
      WHEN 'store' THEN store_id
      WHEN 'auction' THEN auction_id
      WHEN 'conversation' THEN conversation_id
      ELSE NULL
    END
  ) STORED;

-- Исторические дубли: оставляем самую свежую жалобу, остальные удаляем.
WITH ranked AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY reporter_id, target_user_id, target_type, target_id
           ORDER BY created_at DESC, id
         ) AS rn
  FROM public.complaints
  WHERE target_id IS NOT NULL
)
DELETE FROM public.complaints c
USING ranked
WHERE c.id = ranked.id AND ranked.rn > 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'complaints_reporter_target_unique'
      AND conrelid = 'public.complaints'::regclass
  ) THEN
    ALTER TABLE public.complaints
      ADD CONSTRAINT complaints_reporter_target_unique
      UNIQUE (reporter_id, target_user_id, target_type, target_id);
  END IF;
END
$$;

COMMENT ON CONSTRAINT complaints_reporter_target_unique ON public.complaints IS
  'M-10: не более одной жалобы от пользователя на одну цель';
