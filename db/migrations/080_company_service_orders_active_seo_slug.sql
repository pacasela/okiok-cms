-- M-14: активный seo_slug company_service_order должен быть уникален.
--
-- Сейчас уникальности нет: две активные заявки с одним slug ломают редирект
-- /seo/<slug> (см. server/routes/userServices.js). Регистронезависимый
-- частичный индекс покрывает только активные заказы с непустым slug.
--
-- При наличии исторических дублей у более старых заказов slug обнуляется
-- (сам заказ и его история сохраняются). На текущей БД дублей нет.
--
-- ROLLBACK:
--   DROP INDEX IF EXISTS public.uq_cso_active_seo_slug;

UPDATE public.company_service_orders c
SET seo_slug = NULL
FROM (
  SELECT id,
         row_number() OVER (
           PARTITION BY lower(seo_slug)
           ORDER BY created_at DESC, id
         ) AS rn
  FROM public.company_service_orders
  WHERE status = 'active' AND seo_slug IS NOT NULL
) d
WHERE c.id = d.id AND d.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS uq_cso_active_seo_slug
  ON public.company_service_orders (lower(seo_slug))
  WHERE status = 'active' AND seo_slug IS NOT NULL;

COMMENT ON INDEX public.uq_cso_active_seo_slug IS
  'M-14: активный seo_slug компании должен быть уникален (регистронезависимо)';
