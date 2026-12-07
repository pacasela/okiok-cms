-- L-17/M-16: ограничения на комиссии в site_settings.
--
-- Текущая строка: merchant_fee_percent=2.50, platform_margin_percent=3.00 —
-- новые ограничения не нарушат. CHECK гарантирует, что админка/скрипт не запишет
-- отрицательную или завышенную комиссию.
--
-- ROLLBACK:
--   ALTER TABLE public.site_settings DROP CONSTRAINT IF EXISTS site_settings_merchant_fee_check;
--   ALTER TABLE public.site_settings DROP CONSTRAINT IF EXISTS site_settings_platform_margin_check;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'site_settings_merchant_fee_check'
      AND conrelid = 'public.site_settings'::regclass
  ) THEN
    ALTER TABLE public.site_settings
      ADD CONSTRAINT site_settings_merchant_fee_check
      CHECK (merchant_fee_percent BETWEEN 0 AND 50);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'site_settings_platform_margin_check'
      AND conrelid = 'public.site_settings'::regclass
  ) THEN
    ALTER TABLE public.site_settings
      ADD CONSTRAINT site_settings_platform_margin_check
      CHECK (platform_margin_percent BETWEEN 0 AND 50);
  END IF;
END
$$;

COMMENT ON CONSTRAINT site_settings_merchant_fee_check ON public.site_settings IS
  'Комиссия продавца: 0..50 процентов';
COMMENT ON CONSTRAINT site_settings_platform_margin_check ON public.site_settings IS
  'Маржа площадки: 0..50 процентов';
