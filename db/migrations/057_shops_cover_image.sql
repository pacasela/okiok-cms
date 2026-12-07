-- =========================================================
-- 057_shops_cover_image.sql
--
-- Исправление: cover_image отсутствовал в обеих таблицах сторис.
--
-- Миграция 056 (применена 2026-10-12) добавляла cover_image только
-- в company_stories, и в применённой на сервере версии этого блока
-- не оказалось вовсе. Из-за этого GET /api/stories/shops/feed падал
-- с 500: запрос выбирает s.cover_image и из company_stories,
-- и из user_stories.
--
-- Поле nullable и идемпотентно: часть сторис — обычные фото,
-- превью нужно только для видео.
-- =========================================================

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

COMMENT ON COLUMN company_stories.cover_image IS 'Превью видео для ленты шопсов';
COMMENT ON COLUMN user_stories.cover_image IS 'Превью видео для ленты шопсов';