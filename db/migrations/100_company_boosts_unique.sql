-- =========================================================
-- 100_company_boosts_unique.sql — MEDIUM БД: дубли company_boosts
--
-- Проблема: INSERT ... ON CONFLICT DO NOTHING в company_boosts не работает —
-- у таблицы нет уникального ключа по (listing_id, boost_type), поэтому
-- повторная покупка создаёт дубли активных бустов.
--
-- ВАЖНО (координация с money-агентом): миграция 090 может добавить такую же
-- уникальность. Перед созданием индекса проверяем существующие ограничения/индексы
-- и ничего не делаем, если уникальность уже есть. Поэтому 090 и 100 можно
-- применять в любом порядке без ошибки и без дублирования.
--
-- Уникальность делаем ЧАСТИЧНОЙ (WHERE is_active = true): история неактивных
-- бустов должна сохраняться.
-- =========================================================

-- 1. Нормализация: среди активных бустов одной пары (listing_id, boost_type)
--    оставляем самый свежий, остальные деактивируем (не удаляем!).
WITH ranked AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY listing_id, boost_type
           ORDER BY created_at DESC, id DESC
         ) AS rn
    FROM public.company_boosts
   WHERE is_active = true
)
UPDATE public.company_boosts b
   SET is_active = false
  FROM ranked r
 WHERE b.id = r.id AND r.rn > 1;

-- 2. Уникальный индекс, только если его ещё нет (в т.ч. если его создала 090).
DO $$
DECLARE
  has_unique boolean := false;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM pg_indexes
     WHERE schemaname = 'public'
       AND tablename = 'company_boosts'
       AND indexdef ILIKE '%UNIQUE%'
       AND indexdef ILIKE '%listing_id%'
       AND indexdef ILIKE '%boost_type%'
  ) OR EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.company_boosts'::regclass
       AND contype IN ('u', 'p')
       AND pg_get_constraintdef(oid) ILIKE '%listing_id%'
       AND pg_get_constraintdef(oid) ILIKE '%boost_type%'
  ) INTO has_unique;

  IF NOT has_unique THEN
    CREATE UNIQUE INDEX uq_company_boosts_active_listing_type
      ON public.company_boosts (listing_id, boost_type)
     WHERE is_active = true;
  END IF;
END
$$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_indexes
     WHERE schemaname = 'public' AND indexname = 'uq_company_boosts_active_listing_type'
  ) THEN
    COMMENT ON INDEX public.uq_company_boosts_active_listing_type IS
      'Один активный буст на (объявление, тип). Duplicate-safe с миграцией 090.';
  END IF;
END
$$;
