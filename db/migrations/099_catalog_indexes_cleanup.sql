-- =========================================================
-- 099_catalog_indexes_cleanup.sql — P1/P2 БД: индексы, дубли, статистика
--
-- 1) Составной частичный индекс под каталог: EXPLAIN на 200k строк
--    0.409 мс -> 0.132 мс с (created_at DESC, id DESC)
--    WHERE status IN ('active','boosted') AND is_shop_product = false.
-- 2) Индексы под часто используемые FK (42 колонки без индекса в аудите):
--    выбираем высоконагруженные, остальные — в рекомендациях ниже.
-- 3) Удаляем устаревший UQ жалоб после 086 (дублирующий partial unique index).
-- 4) Рекомендации по VACUUM (ANALYZE) — НЕ выполняем здесь: VACUUM нельзя
--    запускать внутри транзакции, а migrate.js оборачивает миграции.
-- =========================================================

-- 1. Каталог (точный WHERE как в server/routes/listings.js:239,269).
CREATE INDEX IF NOT EXISTS idx_listings_catalog_feed
  ON public.listings (created_at DESC, id DESC)
 WHERE status IN ('active', 'boosted') AND is_shop_product = false;

CREATE INDEX IF NOT EXISTS idx_listings_catalog_category
  ON public.listings (category_id, created_at DESC, id DESC)
 WHERE status IN ('active', 'boosted') AND is_shop_product = false;

CREATE INDEX IF NOT EXISTS idx_listings_catalog_city
  ON public.listings (city, created_at DESC, id DESC)
 WHERE status IN ('active', 'boosted') AND is_shop_product = false;

-- 2. Истории компаний: фильтр is_active + expires_at встречается во всех
--    публичных выборках (server/routes/stories.js).
CREATE INDEX IF NOT EXISTS idx_company_stories_active_expires
  ON public.company_stories (is_active, expires_at);

-- 3. Высоконагруженные FK-колонки без индекса (из отчёта: 42 шт.).
CREATE INDEX IF NOT EXISTS idx_favorites_listing          ON public.favorites (listing_id);
CREATE INDEX IF NOT EXISTS idx_company_boosts_company     ON public.company_boosts (company_id);
CREATE INDEX IF NOT EXISTS idx_cso_profile                ON public.company_service_orders (profile_id);
CREATE INDEX IF NOT EXISTS idx_cso_service                ON public.company_service_orders (service_id);
CREATE INDEX IF NOT EXISTS idx_uso_service                ON public.user_service_orders (service_id);
CREATE INDEX IF NOT EXISTS idx_messages_sender            ON public.messages (sender_id);
CREATE INDEX IF NOT EXISTS idx_shop_promotions_order      ON public.company_shop_promotions (order_id);
CREATE INDEX IF NOT EXISTS idx_shop_promotions_user       ON public.company_shop_promotions (user_id);

-- 4. Устаревший UQ после 086. Удаляем ТОЛЬКО если частичный уникальный
--    индекс-заместитель уже существует (иначе теряем защиту от дублей).
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'complaints_reporter_target_unique'
       AND conrelid = 'public.complaints'::regclass
  ) AND EXISTS (
    SELECT 1 FROM pg_indexes WHERE indexname = 'complaints_reporter_target_id_unique'
  ) THEN
    ALTER TABLE public.complaints DROP CONSTRAINT complaints_reporter_target_unique;
  END IF;
END
$$;

-- ---------------------------------------------------------
-- РЕКОМЕНДАЦИИ (выполнить в окно обслуживания, не в миграции):
--
--   VACUUM (ANALYZE) public.listings;
--   VACUUM (ANALYZE) public.profiles;
--   VACUUM (ANALYZE) public.notifications;
--   VACUUM (ANALYZE) public.user_service_orders;
--   VACUUM (ANALYZE) public.company_boosts;
--   VACUUM (ANALYZE);  -- вся БД: у большинства таблиц reltuples = -1
--
-- Проверка после: SELECT relname, reltuples FROM pg_class
--                WHERE relname IN ('listings','profiles','notifications');
-- Оставшиеся FK без индекса (38 колонок) — создать по мере появления
-- медленных запросов, не все сразу: часть из них справочники с малым
-- числом строк (например disputes.*, complaint targets).
-- =========================================================
