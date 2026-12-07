-- =========================================================
-- 066_templates_modules.sql
-- Шаблоны и модули OkiOk, schemaVersion 2.
--
-- Маршрут server/routes/templates.js умеет создавать/дополнять эту схему
-- самостоятельно (идемпотентно), поэтому миграция нужна для документации,
-- чистых установок и CI. Встроенные шаблоны также досеваются в маршруте,
-- чтобы их нельзя было потерять при обновлении.
-- =========================================================

CREATE TABLE IF NOT EXISTS site_templates (
  id           text PRIMARY KEY,
  name         text NOT NULL,
  version      text NOT NULL DEFAULT '1.0.0',
  type         text NOT NULL DEFAULT 'template',
  description  text DEFAULT '',
  author       text DEFAULT '',
  manifest     jsonb NOT NULL DEFAULT '{}'::jsonb,
  path         text,
  is_active    boolean NOT NULL DEFAULT false,
  installed_at timestamptz NOT NULL DEFAULT now(),
  installed_by uuid
);

ALTER TABLE site_templates ADD COLUMN IF NOT EXISTS is_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE site_templates ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'upload';
ALTER TABLE site_templates ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 100;

-- Встроенные шаблоны не имеют папки с файлами: path должен допускать NULL.
ALTER TABLE site_templates ALTER COLUMN path DROP NOT NULL;

ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS templates_allow_scripts boolean NOT NULL DEFAULT false;

-- Индексы для публичной выборки и админского списка.
CREATE INDEX IF NOT EXISTS idx_site_templates_enabled
  ON site_templates (is_enabled, type, sort_order);

-- Встроенные шаблоны движка. is_active/is_enabled у существующих строк
-- не перезаписываются: ON CONFLICT обновляет только метаданные.
INSERT INTO site_templates
  (id, name, version, type, description, author, manifest, path,
   is_active, is_enabled, source, sort_order)
VALUES
  ('builtin-light', 'Светлая', '2.0.0', 'template',
   'Базовая светлая палитра OkiOk. Дневной режим для всего сайта.',
   'OkiOk Engine',
   '{"schemaVersion":2,"builtin":true,"theme":"light","capabilities":["theme"],"slots":[],"settings":[]}'::jsonb,
   NULL, true, true, 'builtin', 10),
  ('builtin-graphite', 'Графит', '2.0.0', 'template',
   'Тёмная нейтральная палитра OkiOk.',
   'OkiOk Engine',
   '{"schemaVersion":2,"builtin":true,"theme":"graphite","capabilities":["theme"],"slots":[],"settings":[]}'::jsonb,
   NULL, false, true, 'builtin', 20),
  ('builtin-slate', 'Сланец', '2.0.0', 'template',
   'Тёмная синевато-серая палитра OkiOk.',
   'OkiOk Engine',
   '{"schemaVersion":2,"builtin":true,"theme":"slate","capabilities":["theme"],"slots":[],"settings":[]}'::jsonb,
   NULL, false, true, 'builtin', 30)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  version = EXCLUDED.version,
  type = EXCLUDED.type,
  description = EXCLUDED.description,
  author = EXCLUDED.author,
  manifest = EXCLUDED.manifest,
  source = 'builtin',
  sort_order = EXCLUDED.sort_order,
  path = NULL;

-- Активным может быть только один шаблон.
UPDATE site_templates SET is_active = false
 WHERE is_active = true
   AND id NOT IN (
     SELECT id FROM site_templates WHERE is_active = true
      ORDER BY installed_at ASC LIMIT 1
   );
