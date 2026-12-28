-- 121: Честные уникальные просмотры объявлений.
--
-- Было: UNIQUE(listing_id, viewer_ip) навсегда — все посетители за одним
-- NAT/оператором считались одним человеком, владелец накручивал себе просмотры,
-- а повторный визит через месяц не учитывался вовсе.
--
-- Стало: уникальность (listing_id, viewer_key, viewed_on), где viewer_key:
--   u:<profile_id>  — авторизованный посетитель,
--   ip:<sha1(ip)>   — гость (IP не хранится открытым текстом в ключе).
-- Один посетитель = один просмотр в день; владелец не учитывается в роуте.
ALTER TABLE listing_views
  ADD COLUMN IF NOT EXISTS viewer_id uuid REFERENCES profiles(id) ON DELETE SET NULL;
ALTER TABLE listing_views
  ADD COLUMN IF NOT EXISTS viewed_on date NOT NULL DEFAULT CURRENT_DATE;
ALTER TABLE listing_views
  ADD COLUMN IF NOT EXISTS viewer_key text;

UPDATE listing_views
   SET viewer_key = COALESCE('u:' || viewer_id::text, 'ip:' || md5(viewer_ip::text))
 WHERE viewer_key IS NULL;

ALTER TABLE listing_views ALTER COLUMN viewer_key SET NOT NULL;
ALTER TABLE listing_views ALTER COLUMN viewer_ip DROP NOT NULL;

-- Старый ключ (listing_id, viewer_ip) больше не нужен.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'listing_views_listing_id_viewer_ip_key'
       AND conrelid = 'listing_views'::regclass
  ) THEN
    ALTER TABLE listing_views DROP CONSTRAINT listing_views_listing_id_viewer_ip_key;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_listing_views_daily
  ON listing_views(listing_id, viewer_key, viewed_on);
CREATE INDEX IF NOT EXISTS idx_listing_views_viewed_on ON listing_views(viewed_on);
