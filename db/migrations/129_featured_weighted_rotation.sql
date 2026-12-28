-- 129_featured_weighted_rotation.sql
-- Взвешенная честная ротация VIP-карусели.
--
-- 128 добавила простое «время последнего показа». Добавленный приоритет новых
-- через ORDER BY last_shown + штраф за возраст приводил к залипанию: у двух
-- самых новых объявлений счёт всегда был меньше, чем у остальных.
--
-- Теперь у каждого VIP есть числовой «долг» featured_rotation_score. После
-- показа долг растёт на 1/вес: у нового объявления вес 2 (долг +0.5), у
-- старого 1 (долг +1). Выбираются объявления с минимальным долгом, поэтому
-- новые показываются чаще, но каждый старый рано или поздно получит показ.
ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS featured_rotation_score double precision NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.listings.featured_rotation_score IS
  'Долг ротации VIP-карусели: чем больше, тем позже следующий показ (weighted fair queue).';

DROP INDEX IF EXISTS idx_listings_featured_rotation;

CREATE INDEX IF NOT EXISTS idx_listings_featured_score
  ON public.listings (featured_rotation_score ASC, created_at DESC)
  WHERE is_featured = true;
