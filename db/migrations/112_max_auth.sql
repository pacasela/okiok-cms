-- 112: MAX-авторизация (вход, регистрация и привязка через MAX-бота).
--
-- max_accounts уже существует (миграция 022): связь profile_id ↔ max_user_id
-- с UNIQUE(max_user_id) и UNIQUE(max_chat_id) — один MAX-аккаунт принадлежит
-- только одному профилю OkiOk. Здесь добавляем только временные сессии входа.

CREATE TABLE IF NOT EXISTS max_auth_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Хранится только SHA-256 от одноразового токена (сам токен не сохраняем).
  token_hash text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'confirmed', 'completed', 'expired', 'rejected')),
  -- login: вход/регистрация; link: привязка MAX к уже авторизованному аккаунту.
  mode text NOT NULL DEFAULT 'login' CHECK (mode IN ('login', 'link')),
  platform text NOT NULL DEFAULT 'web' CHECK (platform IN ('web', 'android')),
  max_user_id bigint,
  max_chat_id text,
  max_username text,
  -- Профиль, вошедший через эту сессию (для mode = login).
  profile_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  -- Профиль, к которому привязывается MAX (для mode = link).
  link_profile_id uuid REFERENCES profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  confirmed_at timestamptz,
  completed_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_max_auth_sessions_token_hash ON max_auth_sessions (token_hash);
CREATE INDEX IF NOT EXISTS idx_max_auth_sessions_expires_at ON max_auth_sessions (expires_at);
CREATE INDEX IF NOT EXISTS idx_max_auth_sessions_status ON max_auth_sessions (status);

ALTER TABLE max_auth_sessions OWNER TO board_user;
GRANT ALL PRIVILEGES ON TABLE max_auth_sessions TO board_user;

-- Чистка просроченных сессий (можно вызывать периодически).
CREATE OR REPLACE FUNCTION cleanup_max_auth_sessions() RETURNS void AS $$
BEGIN
  DELETE FROM max_auth_sessions
  WHERE expires_at < now() - interval '7 days'
     OR status IN ('completed', 'expired', 'rejected')
        AND created_at < now() - interval '7 days';
END;
$$ LANGUAGE plpgsql;
