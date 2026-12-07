-- 057_shop_product_flag.sql
--
-- Товары, созданные внутри шопса, не должны появляться в общей ленте
-- объявлений («Новые объявления», поиск, категории) — их место в ленте
-- шопсов. Флаг, а не отдельная таблица: товар остаётся обычным объявлением
-- (id, slug, карточка, страница /product/...), но исключён из выдач
-- для объявлений через WHERE is_shop_product = false.
--
-- Идемпотентно: ADD COLUMN IF NOT EXISTS.
-- =========================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'listings' AND column_name = 'is_shop_product'
  ) THEN
    ALTER TABLE listings
      ADD COLUMN is_shop_product boolean NOT NULL DEFAULT false;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_listings_shop_product ON listings(is_shop_product);
