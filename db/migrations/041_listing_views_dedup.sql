-- =========================================================
-- 041_listing_views_dedup.sql - защита просмотров объявлений
--
-- Проблема: POST /api/listings/:id/views безусловно инкрементил
-- views_count через increment_listing_views() без дедупликации.
-- Это позволяло накручивать просмотры неограниченно (влияет на
-- сортировку "popular" и статистику).
--
-- Решение: таблица listing_views с уникальным ключом по
-- (listing_id, viewer_ip). Обработчик делает INSERT ... ON CONFLICT
-- DO NOTHING и инкрементит счётчик только при фактически новой
-- вставке. Повторный просмотр с того же IP не засчитывается.
--
-- Всё идемпотентно и безопасно для live-БД.
-- =========================================================

CREATE TABLE IF NOT EXISTS listing_views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  viewer_ip inet NOT NULL,
  viewed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (listing_id, viewer_ip)
);

CREATE INDEX IF NOT EXISTS idx_listing_views_listing ON listing_views(listing_id);
CREATE INDEX IF NOT EXISTS idx_listing_views_ip ON listing_views(viewer_ip);
