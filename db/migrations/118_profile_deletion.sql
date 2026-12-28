-- 118: Удаление профиля через 30 дней после запроса.
-- В течение срока профиль работает как обычно, удаление можно отменить.
-- По истечении срока фоновый таймер удаляет (или обезличивает) профиль.
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS deletion_requested_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_profiles_deletion_requested
  ON profiles(deletion_requested_at)
  WHERE deletion_requested_at IS NOT NULL;
