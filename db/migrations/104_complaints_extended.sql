-- 104: жалобы на сторис/отзывы + реальные действия модерации.
-- Идемпотентно: можно применять повторно (в т.ч. поверх 078/086).
--
-- 1. complement_targets: story_id (одна колонка на две таблицы сторис —
--    company_stories/user_stories, поэтому FK поставить нельзя), review_id
--    (FK на reviews с ON DELETE SET NULL).
-- 2. generated target_id пересоздаём: Postgres не разрешает ALTER GENERATED,
--    поэтому дропаем зависимые индексы, колонку и создаём заново с новым CASE.
-- 3. Unique partial index из 086 восстанавливаем обязательно.
-- 4. Дополнительные поля: moderation_action (журнал решений) и
--    companies.blocked_reason (причина блокировки магазина).

-- ---------------------------------------------------------------------------
-- 1. Новые колонки
-- ---------------------------------------------------------------------------
ALTER TABLE public.complaints ADD COLUMN IF NOT EXISTS story_id uuid;
ALTER TABLE public.complaints ADD COLUMN IF NOT EXISTS review_id uuid;
ALTER TABLE public.complaints ADD COLUMN IF NOT EXISTS moderation_action text;

ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS blocked_reason text NOT NULL DEFAULT '';

-- FK на отзыв: idempotent по имени ограничения.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'complaints_review_id_fkey'
       AND conrelid = 'public.complaints'::regclass
  ) THEN
    ALTER TABLE public.complaints
      ADD CONSTRAINT complaints_review_id_fkey
      FOREIGN KEY (review_id) REFERENCES public.reviews(id) ON DELETE SET NULL;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. target_type: добавляем 'story' к существующему CHECK (034).
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_def text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def
    FROM pg_constraint
   WHERE conname = 'complaints_target_type_check'
     AND conrelid = 'public.complaints'::regclass;

  IF v_def IS NULL THEN
    ALTER TABLE public.complaints ADD CONSTRAINT complaints_target_type_check
      CHECK (target_type IN (
        'user','listing','product','message','review','store',
        'auction','conversation','story'
      ));
  ELSIF position('story' in v_def) = 0 THEN
    ALTER TABLE public.complaints DROP CONSTRAINT complaints_target_type_check;
    ALTER TABLE public.complaints ADD CONSTRAINT complaints_target_type_check
      CHECK (target_type IN (
        'user','listing','product','message','review','store',
        'auction','conversation','story'
      ));
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 3. Пересоздание generated target_id (если он ещё не знает story/review).
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_expr text;
  v_idx record;
BEGIN
  SELECT pg_get_expr(d.adbin, d.adrelid) INTO v_expr
    FROM pg_attribute a
    JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
   WHERE a.attrelid = 'public.complaints'::regclass
     AND a.attname = 'target_id'
     AND NOT a.attisdropped;

  IF v_expr IS NULL OR position('story_id' in v_expr) = 0
                   OR position('review_id' in v_expr) = 0 THEN
    -- Все индексы, которые ссылаются на target_id, нужно снять до DROP COLUMN.
    FOR v_idx IN
      SELECT indexname FROM pg_indexes
       WHERE schemaname = 'public' AND tablename = 'complaints'
         AND indexdef LIKE '%target_id%'
    LOOP
      EXECUTE format('DROP INDEX IF EXISTS public.%I', v_idx.indexname);
    END LOOP;

    ALTER TABLE public.complaints DROP COLUMN IF EXISTS target_id;
    ALTER TABLE public.complaints ADD COLUMN target_id uuid GENERATED ALWAYS AS (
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
        ELSE NULL
      END
    ) STORED;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 4. Дедупликация и уникальный partial индекс из 086.
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 5. Индексы новых целей.
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_complaints_story_id ON public.complaints (story_id);
CREATE INDEX IF NOT EXISTS idx_complaints_review_id ON public.complaints (review_id);

COMMENT ON COLUMN public.complaints.story_id IS
  'ID сторис: company_stories или user_stories (общая колонка, FK невозможен)';
COMMENT ON COLUMN public.complaints.review_id IS
  'ID отзыва из reviews (ON DELETE SET NULL)';
