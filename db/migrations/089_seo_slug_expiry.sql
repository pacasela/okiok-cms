-- Частичный UNIQUE по seo_slug не учитывал expires_at: после окончания
-- услуги слог оставался заблокированным навсегда, а приложение считало его
-- свободным. Уникальность обеспечивается advisory lock + проверкой в
-- транзакции покупки, поэтому индекс заменяем на обычный поисковый.
DROP INDEX IF EXISTS public.uq_cso_active_seo_slug;

CREATE INDEX IF NOT EXISTS idx_cso_active_seo_slug
  ON public.company_service_orders (lower(seo_slug))
  WHERE status = 'active' AND seo_slug IS NOT NULL;

-- Просроченные заказы больше не считаются активными ни в одном запросе.
-- Постоянный перевод в 'expired' делает expire_user_services() из миграции 096.
