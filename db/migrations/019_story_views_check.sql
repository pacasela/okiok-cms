-- =========================================================
-- 019_story_views_check.sql — аудит безопасности
--
-- На story_views обе FK (company_story_id, user_story_id) nullable без
-- ограничения, поэтому возможна строка без цели или с двумя целями сразу.
-- Добавляем CHECK, что заполнена ровно одна из двух колонок.
--
-- Идемпотентно: DROP CONSTRAINT IF EXISTS перед добавлением.
-- =========================================================

-- Удаляем существующее ограничение, если оно есть.
ALTER TABLE story_views
  DROP CONSTRAINT IF EXISTS story_views_one_target_check;

-- CHECK: ровно одна из company_story_id / user_story_id заполнена.
ALTER TABLE story_views
  ADD CONSTRAINT story_views_one_target_check
  CHECK (
    (company_story_id IS NOT NULL)::int + (user_story_id IS NOT NULL)::int = 1
  );