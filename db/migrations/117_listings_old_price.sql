-- 117: «Старая и новая цена» у объявления.
-- Продавец может указать прежнюю цену: в карточке она показывается
-- зачёркнутой рядом с текущей (только если старая больше новой).
ALTER TABLE listings ADD COLUMN IF NOT EXISTS old_price numeric(12,2);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'listings_old_price_nonnegative'
       AND conrelid = 'listings'::regclass
  ) THEN
    ALTER TABLE listings
      ADD CONSTRAINT listings_old_price_nonnegative CHECK (old_price IS NULL OR old_price >= 0);
  END IF;
END $$;
