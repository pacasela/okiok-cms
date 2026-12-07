-- 055: push_tokens для нативного Android-клиента (RuStore Push SDK)
--
-- Таблица использовалась в server/routes/auth.js (POST/DELETE /api/auth/push-token)
-- и в server/notifications.js (Expo Push), но ни одной миграции на неё не было —
-- из-за чего регистрация токена падала с 500.
--
-- Токены RuStore не проходят проверку Expo.isExpoPushToken(), поэтому
-- отправка разделена по формату: Expo-токены уходят в expo-server-sdk,
-- остальные (платформа android/rustore) — в RuStore Push.
--
-- platform:
--   'expo'    — Expo/FCM токены (старое мобильное приложение)
--   'android' — RuStore токены нативного приложения
--   'rustore' — то же самое, явное значение для новых клиентов

CREATE TABLE IF NOT EXISTS push_tokens (
  user_id      uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  token        text NOT NULL,
  platform     text NOT NULL DEFAULT 'android',
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (token)
);

-- Upsert в routes/auth.js: ON CONFLICT (token) DO UPDATE
CREATE UNIQUE INDEX IF NOT EXISTS idx_push_tokens_token ON push_tokens (token);

-- Раздача по пользователю + чистка старых устройств
CREATE INDEX IF NOT EXISTS idx_push_tokens_user ON push_tokens (user_id);
CREATE INDEX IF NOT EXISTS idx_push_tokens_last_seen ON push_tokens (last_seen_at);

COMMENT ON TABLE push_tokens IS 'Push-токены устройств: RuStore Push SDK и Expo/FCM';
COMMENT ON COLUMN push_tokens.platform IS 'expo | android | rustore';