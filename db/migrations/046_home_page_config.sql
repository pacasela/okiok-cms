-- =========================================================
-- 046_home_page_config.sql — конфигурация главной страницы
--
-- server/index.js (GET/PUT /api/home-config) читает/пишет таблицу
-- home_page_config, которая не создавалась ни одной миграцией, из-за
-- чего конструктор главной падал с 500 на любом окружении.
-- =========================================================

CREATE TABLE IF NOT EXISTS home_page_config (
  id         integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  config     jsonb NOT NULL DEFAULT '{"modules":[],"global":{}}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);

-- Строка-синглтон, чтобы GET /api/home-config сразу отдавал дефолт.
INSERT INTO home_page_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;