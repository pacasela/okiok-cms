-- 128_featured_rotation.sql
-- Ротация VIP-объявлений в карусели главной.
--
-- Раньше /api/listings/featured всегда отдавал одни и те же 12 объявлений
-- (ORDER BY created_at DESC + кэш 30 с): при большом числе VIP часть никогда
-- не показывалась. Теперь выборка идёт по кругу: сначала те, кого показывали
-- реже (featured_last_shown_at ASC NULLS FIRST), после выдачи время
-- обновляется.
ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS featured_last_shown_at timestamptz;

COMMENT ON COLUMN public.listings.featured_last_shown_at IS
  'Когда VIP-объявление последний раз попало в карусель главной (ротация).';

CREATE INDEX IF NOT EXISTS idx_listings_featured_rotation
  ON public.listings (featured_last_shown_at ASC NULLS FIRST, created_at DESC)
  WHERE is_featured = true;

-- Разовая инициализация: распределяем текущие VIP по времени, чтобы первый
-- запрос после миграции не выдал всем одинаковый порядок.
UPDATE public.listings l
   SET featured_last_shown_at = s.ts
  FROM (
    SELECT id,
           now() - (row_number() OVER (ORDER BY created_at DESC)) * interval '1 minute' AS ts
      FROM public.listings
     WHERE is_featured = true
       AND featured_last_shown_at IS NULL
  ) s
 WHERE l.id = s.id;
