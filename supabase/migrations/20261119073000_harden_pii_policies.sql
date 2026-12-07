-- L-06 / hardening: убираем чтение персональных данных для anon.
--
-- Первичный рантайм проекта не использует Supabase, но если эти миграции
-- применялись, опасные политики остаются в базе. Миграция идемпотентна.
--
-- 1) profiles: только владелец профиля.
-- 2) site_settings: в таблице есть smtp_pass, telegram_bot_token, max_bot_token —
--    анонимный доступ убран, чтение только администратору.
-- 3) company_subscribers: связи user_id <-> company_id — только владелец/админ.
--
-- ROLLBACK: вернуть прежние политики вручную (не рекомендуется).

DO $$
BEGIN
  IF to_regclass('public.profiles') IS NOT NULL THEN
    DROP POLICY IF EXISTS "profiles_public_read" ON public.profiles;
    CREATE POLICY "profiles_public_read" ON public.profiles FOR SELECT
      TO authenticated USING (auth.uid() = id);
  END IF;

  IF to_regclass('public.site_settings') IS NOT NULL THEN
    DROP POLICY IF EXISTS "settings_public_read" ON public.site_settings;
    CREATE POLICY "settings_public_read" ON public.site_settings FOR SELECT
      TO authenticated USING (public.is_admin());
  END IF;

  IF to_regclass('public.company_subscribers') IS NOT NULL THEN
    DROP POLICY IF EXISTS "subscribers_public_read" ON public.company_subscribers;
    CREATE POLICY "subscribers_public_read" ON public.company_subscribers FOR SELECT
      TO authenticated USING (auth.uid() = user_id OR public.is_admin());
  END IF;
END
$$;
