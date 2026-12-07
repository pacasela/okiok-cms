-- =========================================================
-- 096_expire_user_services.sql — P0 БД: истечение платных услуг
--
-- Проблема: в проде есть user_service_orders со status='active' и
-- expires_at в прошлом, а флаги listings (is_urgent/is_highlighted/
-- is_featured/status='boosted') остаются включёнными навсегда.
-- Источник истины — active-заказ с expires_at > now(), а не колонка.
--
-- Решение: идемпотентная функция expire_user_services(), вызываемая
-- hourly из server/expiryTimer.js (или pg_cron), + разовая нормализация
-- при применении миграции.
--
-- ВАЖНО: миграция не трогает деньги/платежи/балансы — только статусы
-- заказов, флаги объявлений, company_boosts и просроченные сессии.
-- =========================================================

CREATE INDEX IF NOT EXISTS idx_uso_active_expires
  ON user_service_orders (expires_at) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_cso_active_expires
  ON company_service_orders (expires_at) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_company_boosts_active_expires
  ON company_boosts (expires_at) WHERE is_active = true;

CREATE OR REPLACE FUNCTION public.expire_user_services()
RETURNS jsonb
LANGUAGE plpgsql
AS $fn$
DECLARE
  v_orders      int := 0;
  v_flags       int := 0;
  v_cso         int := 0;
  v_boosts      int := 0;
  v_company     int := 0;
  v_sessions    int := 0;
  v_n           int;
BEGIN
  -- 1. Просроченные заказы физлиц: active -> expired.
  WITH x AS (
    UPDATE public.user_service_orders
       SET status = 'expired'
     WHERE status = 'active' AND expires_at <= now()
    RETURNING 1
  )
  SELECT count(*) INTO v_orders FROM x;

  -- 2. Сброс boost-флагов объявлений, по которым истёк заказ.
  --    Не трогаем объявления, где есть ДРУГОЙ активный заказ той же услуги.
  UPDATE public.listings l
     SET is_highlighted = false, highlighted_until = NULL
   WHERE l.is_highlighted
     AND EXISTS (
       SELECT 1 FROM public.user_service_orders o
       JOIN public.paid_services s ON s.id = o.service_id
       WHERE o.listing_id = l.id AND s.code = 'highlight' AND o.status = 'expired'
     )
     AND NOT EXISTS (
       SELECT 1 FROM public.user_service_orders o
       JOIN public.paid_services s ON s.id = o.service_id
       WHERE o.listing_id = l.id AND s.code = 'highlight'
         AND o.status = 'active' AND o.expires_at > now()
     );
  GET DIAGNOSTICS v_n = ROW_COUNT; v_flags := v_flags + v_n;

  UPDATE public.listings l
     SET is_urgent = false, urgent_until = NULL
   WHERE l.is_urgent
     AND EXISTS (
       SELECT 1 FROM public.user_service_orders o
       JOIN public.paid_services s ON s.id = o.service_id
       WHERE o.listing_id = l.id AND s.code = 'urgent' AND o.status = 'expired'
     )
     AND NOT EXISTS (
       SELECT 1 FROM public.user_service_orders o
       JOIN public.paid_services s ON s.id = o.service_id
       WHERE o.listing_id = l.id AND s.code = 'urgent'
         AND o.status = 'active' AND o.expires_at > now()
     );
  GET DIAGNOSTICS v_n = ROW_COUNT; v_flags := v_flags + v_n;

  UPDATE public.listings l
     SET is_featured = false, featured_until = NULL
   WHERE l.is_featured
     AND EXISTS (
       SELECT 1 FROM public.user_service_orders o
       JOIN public.paid_services s ON s.id = o.service_id
       WHERE o.listing_id = l.id AND s.code = 'vip' AND o.status = 'expired'
     )
     AND NOT EXISTS (
       SELECT 1 FROM public.user_service_orders o
       JOIN public.paid_services s ON s.id = o.service_id
       WHERE o.listing_id = l.id AND s.code = 'vip'
         AND o.status = 'active' AND o.expires_at > now()
     );
  GET DIAGNOSTICS v_n = ROW_COUNT; v_flags := v_flags + v_n;

  UPDATE public.listings l
     SET status = 'active', promoted_until = NULL
   WHERE l.status = 'boosted'
     AND EXISTS (
       SELECT 1 FROM public.user_service_orders o
       JOIN public.paid_services s ON s.id = o.service_id
       WHERE o.listing_id = l.id AND s.code = 'bump' AND o.status = 'expired'
     )
     AND NOT EXISTS (
       SELECT 1 FROM public.user_service_orders o
       JOIN public.paid_services s ON s.id = o.service_id
       WHERE o.listing_id = l.id AND s.code = 'bump'
         AND o.status = 'active' AND o.expires_at > now()
     );
  GET DIAGNOSTICS v_n = ROW_COUNT; v_flags := v_flags + v_n;

  -- 3. Компании: заказы и boosts.
  WITH x AS (
    UPDATE public.company_service_orders
       SET status = 'expired'
     WHERE status = 'active' AND expires_at <= now()
    RETURNING 1
  )
  SELECT count(*) INTO v_cso FROM x;

  WITH x AS (
    UPDATE public.company_boosts
       SET is_active = false
     WHERE is_active = true AND expires_at <= now()
    RETURNING 1
  )
  SELECT count(*) INTO v_boosts FROM x;

  -- 4. Флаги companies (та же логика, что resetExpiredCompanyServiceFlags
  --    в server/routes/userServices.js: ручная проверка админки не сбрасывается).
  UPDATE public.companies c
     SET is_verified = false
   WHERE c.is_verified
     AND EXISTS (
       SELECT 1 FROM public.company_service_orders o
       JOIN public.paid_services s ON s.id = o.service_id
       WHERE o.company_id = c.id AND s.code IN ('co_verified', 'verified_seller')
     )
     AND NOT EXISTS (
       SELECT 1 FROM public.company_service_orders o
       JOIN public.paid_services s ON s.id = o.service_id
       WHERE o.company_id = c.id AND s.code IN ('co_verified', 'verified_seller')
         AND o.status = 'active' AND o.expires_at > now()
     );
  GET DIAGNOSTICS v_n = ROW_COUNT; v_company := v_company + v_n;

  UPDATE public.companies c
     SET is_premium = false
   WHERE c.is_premium
     AND EXISTS (
       SELECT 1 FROM public.company_service_orders o
       JOIN public.paid_services s ON s.id = o.service_id
       WHERE o.company_id = c.id AND s.code IN ('co_premium_vitrina', 'premium_showcase')
     )
     AND NOT EXISTS (
       SELECT 1 FROM public.company_service_orders o
       JOIN public.paid_services s ON s.id = o.service_id
       WHERE o.company_id = c.id AND s.code IN ('co_premium_vitrina', 'premium_showcase')
         AND o.status = 'active' AND o.expires_at > now()
     );
  GET DIAGNOSTICS v_n = ROW_COUNT; v_company := v_company + v_n;

  -- 5. Истёкшие сессии: помечаем отозванными (P2).
  WITH x AS (
    UPDATE public.sessions
       SET revoked_at = now()
     WHERE revoked_at IS NULL AND expires_at <= now()
    RETURNING 1
  )
  SELECT count(*) INTO v_sessions FROM x;

  RETURN jsonb_build_object(
    'orders_expired', v_orders,
    'listing_flags_reset', v_flags,
    'company_orders_expired', v_cso,
    'company_boosts_expired', v_boosts,
    'company_flags_reset', v_company,
    'sessions_revoked', v_sessions,
    'ran_at', now()
  );
END
$fn$;

COMMENT ON FUNCTION public.expire_user_services() IS
  'Идемпотентная нормализация истёкших платных услуг/бустов. Вызывать hourly.';

-- Разовая нормализация существующих данных при применении миграции.
-- Повторный вызов безопасен (функция идемпотентна).
SELECT public.expire_user_services();
