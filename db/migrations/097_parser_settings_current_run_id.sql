-- =========================================================
-- 097_parser_settings_current_run_id.sql — P0 БД
--
-- parser_settings.current_run_id — uuid, а parser_logs.id — bigserial.
-- FK между ними невозможен, колонка нигде не читается/не пишется и
-- является наследием старой схемы. Удаляем.
--
-- Идемпотентно: DROP COLUMN IF EXISTS.
-- =========================================================

ALTER TABLE public.parser_settings DROP COLUMN IF EXISTS current_run_id;

COMMENT ON TABLE public.parser_settings IS
  'Синглетон настроек парсера (id=1). Активные запуски контекстны, в БД не хранятся.';
