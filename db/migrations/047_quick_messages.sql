-- =========================================================
-- 047_quick_messages.sql — типовые сообщения модератора/оператора
--
-- Раньше файл лежал только в server/migrations/033_quick_messages.sql,
-- который migrate.js не читает (читает db/migrations), поэтому таблица
-- никогда не создавалась миграциями, и CRUD в routes/admin.js и
-- routes/operator.js падал с "relation quick_messages does not exist".
-- =========================================================

CREATE TABLE IF NOT EXISTS quick_messages (
  id         SERIAL PRIMARY KEY,
  title      VARCHAR(255) NOT NULL,
  text       TEXT NOT NULL,
  sort_order INTEGER DEFAULT 0,
  is_active  BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);