-- =========================================================
-- 056_shop_products.sql
--
-- «Шопсы»: к сторис можно привязать товар — в ленте под видео
-- показывается карточка объявления (фото, название, цена).
--
-- Поле nullable: не у каждого шопса есть товар. ON DELETE SET NULL —
-- если объявление удалили, шопс остаётся, просто без карточки.
-- Идемпотентно: ADD COLUMN IF NOT EXISTS.
-- =========================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'user_stories' AND column_name = 'listing_id'
  ) THEN
    ALTER TABLE user_stories
      ADD COLUMN listing_id uuid REFERENCES listings(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'company_stories' AND column_name = 'listing_id'
  ) THEN
    ALTER TABLE company_stories
      ADD COLUMN listing_id uuid REFERENCES listings(id) ON DELETE SET NULL;
  END IF;
END $$;

-- ------------------------------------------------------------
-- 5. cover_image — превью видео в списках.
--    Роут публикации пишет это поле с самого начала, а в схеме его
--    не было: insert молча падал бы.
--
--    Поле нужно ОБЕИМ таблицам: GET /api/stories/shops/feed выбирает
--    s.cover_image и из company_stories, и из user_stories. Когда
--    колонка была только в company_stories, запрос ленты падал с 500
--    («column s.cover_image does not exist»). Идемпотентно.
-- ------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'company_stories' AND column_name = 'cover_image'
  ) THEN
    ALTER TABLE company_stories ADD COLUMN cover_image text;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'user_stories' AND column_name = 'cover_image'
  ) THEN
    ALTER TABLE user_stories ADD COLUMN cover_image text;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_user_stories_listing ON user_stories(listing_id);
CREATE INDEX IF NOT EXISTS idx_company_stories_listing ON company_stories(listing_id);
