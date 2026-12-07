-- 071: реестр расширений (рантайм-модулей).
--
-- Модуль — это отдельный пакет в modules/<id>/ со своим module.json,
-- backend/, migrations/ и public/. Ядро discovers пакеты, сохраняет их
-- метаданные здесь, применяет миграции модуля и подключает его API/ассеты.
--
-- Важно: включение/выключение модуля хранится ТОЛЬКО в этой таблице.
-- Повторный деплой обновляет name/version/manifest, но не сбрасывает enabled.

CREATE TABLE IF NOT EXISTS runtime_modules (
  id             text PRIMARY KEY,
  name           text NOT NULL,
  version        text NOT NULL DEFAULT '1.0.0',
  description    text,
  enabled        boolean NOT NULL DEFAULT true,
  manifest       jsonb NOT NULL DEFAULT '{}'::jsonb,
  frontend_entry text,
  backend_entry  text,
  installed_at   timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS module_migrations (
  module_id  text NOT NULL,
  filename   text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (module_id, filename)
);

CREATE INDEX IF NOT EXISTS idx_runtime_modules_enabled ON runtime_modules (enabled);
