-- 058_company_invites.sql
-- Приглашения сотрудников по email + одноразовый код/ссылка.
--
-- Зачем: сейчас сотрудника добавляют ручным вводом UUID пользователя —
-- неудобно и легко ошибиться. Владелец компании вводит email, система
-- находит профиль, создаёт приглашение с кодом и ссылкой; сотрудник
-- переходит по ссылке и попадает в company_members автоматически.
--
-- Если пользователь с таким email не найден — приглашение не создаётся,
-- возвращается ошибка «Пользователь с таким email не найден».
--
-- Идемпотентно: CREATE TABLE IF NOT EXISTS.
-- =========================================================

CREATE TABLE IF NOT EXISTS company_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  email text NOT NULL,
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  code text UNIQUE NOT NULL,
  role text NOT NULL DEFAULT 'moderator'
    CHECK (role IN ('owner','moderator')),
  created_by uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  used_at timestamptz,
  used_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_company_invites_company ON company_invites(company_id);
CREATE INDEX IF NOT EXISTS idx_company_invites_code ON company_invites(code);
CREATE INDEX IF NOT EXISTS idx_company_invites_user ON company_invites(user_id);

-- Функция генерации кода приглашения (8 символов из безопасного алфавита).
CREATE OR REPLACE FUNCTION generate_invite_code()
RETURNS text
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN upper(substring(
    encode(gen_random_bytes(6), 'base64')
    , 1, 8
  ));
END;
$$;
