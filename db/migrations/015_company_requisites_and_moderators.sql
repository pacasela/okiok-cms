-- =========================================================
-- 015_company_requisites_and_moderators.sql — Этап 2
--
-- Расширяет таблицу companies реквизитами и добавляет таблицу
-- company_members для управления владельцами и модераторами компаний.
--
-- Основные правила:
--   * companies.user_id остаётся "владельцем по умолчанию" (обратная
--     совместимость), НО с этого этапа владелец = запись company_members
--     с role='owner'. Триггер при создании компании заносит владельца.
--   * Модератор (role='moderator') имеет права на контент, но не может
--     менять реквизиты / владельца / удалять компанию.
--
-- Всё идемпотентно и безопасно для live-БД.
-- =========================================================

-- ---------------------------------------------------------
-- 1. COMPANIES — реквизиты юридического лица
-- ---------------------------------------------------------
ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS ogrn text DEFAULT '',
  ADD COLUMN IF NOT EXISTS kpp text DEFAULT '',
  ADD COLUMN IF NOT EXISTS legal_address text DEFAULT '',
  ADD COLUMN IF NOT EXISTS bank_details jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS contact_person text DEFAULT '';

-- ---------------------------------------------------------
-- 2. COMPANY MEMBERS — владельцы и модераторы
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS company_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'moderator'
    CHECK (role IN ('owner','moderator')),
  can_manage_products boolean NOT NULL DEFAULT true,
  can_manage_listings boolean NOT NULL DEFAULT true,
  can_manage_orders boolean NOT NULL DEFAULT true,
  can_manage_stories boolean NOT NULL DEFAULT true,
  can_respond_reviews boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_company_members_company ON company_members(company_id);
CREATE INDEX IF NOT EXISTS idx_company_members_user ON company_members(user_id);

-- Триггер обновления updated_at.
DROP TRIGGER IF EXISTS company_members_set_updated_at ON company_members;
CREATE TRIGGER company_members_set_updated_at
  BEFORE UPDATE ON company_members
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------
-- 3. ТРИГГЕР: при создании компании заносим владельца
--    в company_members (role='owner').
-- ---------------------------------------------------------
CREATE OR REPLACE FUNCTION sync_company_owner_member()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- Заносим владельца как owner-запись, если его ещё нет.
  INSERT INTO company_members (company_id, user_id, role)
  VALUES (NEW.id, NEW.user_id, 'owner')
  ON CONFLICT (company_id, user_id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS companies_sync_owner_member ON companies;
CREATE TRIGGER companies_sync_owner_member
  AFTER INSERT ON companies
  FOR EACH ROW EXECUTE FUNCTION sync_company_owner_member();

-- ---------------------------------------------------------
-- 4. БЭКФИЛЛ: существующие компании, у которых ещё нет owner-записи.
--    (Выполняется после создания таблицы и триггера.)
-- ---------------------------------------------------------
INSERT INTO company_members (company_id, user_id, role)
SELECT c.id, c.user_id, 'owner'
FROM companies c
WHERE NOT EXISTS (
  SELECT 1 FROM company_members cm
  WHERE cm.company_id = c.id AND cm.user_id = c.user_id
);