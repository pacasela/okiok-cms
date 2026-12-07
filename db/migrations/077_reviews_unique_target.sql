-- M-09: не более одной рецензии от одного пользователя на одну цель.
--
-- В текущей схеме reviews нет колонок target_type/target_id: цель хранится
-- в company_id / listing_id / target_user_id. Добавляем вычисляемые (STORED)
-- колонки-проекции, затем накладываем UNIQUE. Существующие строки не меняются,
-- кроме возможного удаления исторических дублей (на текущей БД их нет).
--
-- ROLLBACK:
--   ALTER TABLE public.reviews DROP CONSTRAINT IF EXISTS reviews_reviewer_target_unique;
--   ALTER TABLE public.reviews DROP COLUMN IF EXISTS target_id;
--   ALTER TABLE public.reviews DROP COLUMN IF EXISTS target_type;

ALTER TABLE public.reviews
  ADD COLUMN IF NOT EXISTS target_type text GENERATED ALWAYS AS (
    CASE
      WHEN company_id IS NOT NULL THEN 'company'
      WHEN listing_id IS NOT NULL THEN 'listing'
      WHEN target_user_id IS NOT NULL THEN 'user'
      ELSE 'unknown'
    END
  ) STORED,
  ADD COLUMN IF NOT EXISTS target_id uuid GENERATED ALWAYS AS (
    COALESCE(company_id, listing_id, target_user_id)
  ) STORED;

-- Если дубли уже есть, оставляем самую свежую рецензию (дедупликация перед
-- созданием уникального ограничения). Удаляются только лишние строки.
WITH ranked AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY reviewer_id, target_type, target_id
           ORDER BY created_at DESC, id
         ) AS rn
  FROM public.reviews
  WHERE target_id IS NOT NULL
)
DELETE FROM public.reviews r
USING ranked
WHERE r.id = ranked.id AND ranked.rn > 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'reviews_reviewer_target_unique'
      AND conrelid = 'public.reviews'::regclass
  ) THEN
    ALTER TABLE public.reviews
      ADD CONSTRAINT reviews_reviewer_target_unique
      UNIQUE (reviewer_id, target_type, target_id);
  END IF;
END
$$;

COMMENT ON CONSTRAINT reviews_reviewer_target_unique ON public.reviews IS
  'M-09: не более одной рецензии от reviewer_id на одну цель (target_type, target_id)';
