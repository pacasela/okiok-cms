-- HIGH-05: объявление компании обязано иметь category_id.
--
-- server/routes/*.js уже требует category_id для company_id, но БД должна
-- гарантировать целостность независимо от кода. Проверка на текущей БД:
--   SELECT count(*) FROM listings WHERE company_id IS NOT NULL AND category_id IS NULL; -- 0
-- violation-строк нет, поэтому ограничение добавляется без изменения данных.
-- Если на другой среде такие строки появятся, миграция упадёт с внятным
-- сообщением — данные не трогаются автоматически.
--
-- Идемпотентно: DO $$ + проверка pg_constraint (как в 079).
--
-- ROLLBACK:
--   ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS chk_listings_company_requires_category;

DO $$
DECLARE
  violations integer;
BEGIN
  SELECT count(*)::integer INTO violations
  FROM public.listings
  WHERE company_id IS NOT NULL AND category_id IS NULL;

  IF violations > 0 THEN
    RAISE EXCEPTION
      'HIGH-05: в listings есть % company-объявлений без category_id. Заполните category_id вручную и повторите миграцию.',
      violations;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_listings_company_requires_category'
      AND conrelid = 'public.listings'::regclass
  ) THEN
    ALTER TABLE public.listings
      ADD CONSTRAINT chk_listings_company_requires_category
      CHECK (company_id IS NULL OR category_id IS NOT NULL);
  END IF;
END
$$;

COMMENT ON CONSTRAINT chk_listings_company_requires_category ON public.listings IS
  'HIGH-05: company-объявление без category_id недопустимо';
