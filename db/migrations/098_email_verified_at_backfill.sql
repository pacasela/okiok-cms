-- =========================================================
-- 098_email_verified_at_backfill.sql — P0 БД
--
-- Наследие миграции 005: 5 профилей имеют email_verified = true, но
-- email_verified_at IS NULL. Восстанавливаем Timestamp и добавляем
-- CHECK, чтобы состояние «verified без даты» больше не возникало.
--
-- Код уже пишет обе колонки вместе (server/routes/auth.js, uniboard.js).
-- NOT VALID + VALIDATE используется, чтобы не блокировать таблицу на
-- время проверки существующих строк.
-- =========================================================

BEGIN;

UPDATE public.profiles
   SET email_verified_at = now()
 WHERE email_verified = true
   AND email_verified_at IS NULL;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_email_verified_at_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_email_verified_at_check
  CHECK (email_verified = false OR email_verified_at IS NOT NULL)
  NOT VALID;

ALTER TABLE public.profiles
  VALIDATE CONSTRAINT profiles_email_verified_at_check;

COMMIT;

COMMENT ON CONSTRAINT profiles_email_verified_at_check ON public.profiles IS
  'Подтверждённый email обязан иметь email_verified_at (backfill в 098).';
