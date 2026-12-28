-- 120: Страйки пользователей за подтверждённые жалобы.
-- Когда страйков накапливается STRIKE_LIMIT, аккаунт блокируется
-- автоматически вместе с объявлениями и магазинами (server/strikes.js).
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS strikes integer NOT NULL DEFAULT 0;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS strikes_updated_at timestamptz;
