-- M-14: цена не может быть отрицательной.
--
-- Проверено на текущей БД: отрицательных price в этих таблицах нет.
-- Добавляем CHECK идемпотентно (DO $$ + проверка pg_constraint).
--
-- ROLLBACK (для каждой таблицы):
--   ALTER TABLE public.<table> DROP CONSTRAINT IF EXISTS chk_<table>_price_nonnegative;

DO $$
DECLARE
  t text;
  cname text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'listings', 'orders', 'paid_services', 'promotions',
    'user_service_orders', 'company_service_orders'
  ] LOOP
    cname := 'chk_' || t || '_price_nonnegative';
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = cname AND conrelid = ('public.' || t)::regclass
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (price >= 0)',
        t, cname
      );
    END IF;
  END LOOP;
END
$$;

COMMENT ON CONSTRAINT chk_paid_services_price_nonnegative ON public.paid_services IS
  'M-14: отрицательная цена услуги запрещена';
