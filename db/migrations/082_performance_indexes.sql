-- Индексы для типовых выборок, которых не хватает в текущей схеме.
--
-- reviews: выдача отзывов компании/продавца с фильтром по статусу и сортировкой
--          по дате (существующий idx_reviews_company покрывает только company_id).
-- complaints: список жалоб на пользователя админке (status + свежесть).
-- listing_views: антидуб просмотров уже покрыт уникальным индексом — не дублируем.
--
-- Все индексы идемпотентны.
--
-- ROLLBACK:
--   DROP INDEX IF EXISTS public.idx_reviews_company_status_created;
--   DROP INDEX IF EXISTS public.idx_complaints_target_status_created;

CREATE INDEX IF NOT EXISTS idx_reviews_company_status_created
  ON public.reviews (company_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_complaints_target_status_created
  ON public.complaints (target_user_id, status, created_at DESC);
