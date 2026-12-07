-- 107_search_settings.sql
-- Настройки «умного» поиска объявлений (админка -> Настройки).
--   search_smart_enabled  - включает разбиение запроса на слова, синонимы и релевантность;
--   search_typo_tolerance - включает нечёткое совпадение (pg_trgm) при опечатках;
--   search_min_query_length - минимальная длина слова запроса, которое учитывается;
--   search_synonyms - JSON-объект вида {"телефон": ["смартфон", "мобильник"]}.
ALTER TABLE site_settings
  ADD COLUMN IF NOT EXISTS search_smart_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS search_typo_tolerance boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS search_min_query_length int NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS search_synonyms jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE site_settings
  DROP CONSTRAINT IF EXISTS site_settings_search_min_query_length_check;
ALTER TABLE site_settings
  ADD CONSTRAINT site_settings_search_min_query_length_check
  CHECK (search_min_query_length BETWEEN 1 AND 10);
