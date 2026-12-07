-- =========================================================
-- 014_telegram_accounts.sql — Этап: Telegram-бот (этап 2)
--
-- Хранит привязки Telegram-аккаунтов к профилям платформы.
--
-- Ключевая защита: один Telegram-аккаунт нельзя привязать к двум
-- профилям (UNIQUE(telegram_user_id) и UNIQUE(telegram_chat_id)),
-- а один профиль может иметь несколько Telegram-аккаунтов, из которых
-- один помечен is_primary = true.
--
-- Всё идемпотентно и безопасно для live-БД.
-- =========================================================

-- ---------------------------------------------------------
-- 1. TELEGRAM ACCOUNTS — привязка TG-аккаунта к профилю
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS telegram_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  telegram_user_id bigint NOT NULL,
  telegram_username text,
  telegram_first_name text,
  telegram_chat_id text NOT NULL,
  is_primary boolean NOT NULL DEFAULT false,
  linked_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (telegram_user_id),
  UNIQUE (telegram_chat_id)
);

-- Индекс для быстрого поиска аккаунтов по профилю.
CREATE INDEX IF NOT EXISTS idx_telegram_accounts_profile ON telegram_accounts(profile_id);

-- Триггер обновления updated_at.
DROP TRIGGER IF EXISTS telegram_accounts_set_updated_at ON telegram_accounts;
CREATE TRIGGER telegram_accounts_set_updated_at
  BEFORE UPDATE ON telegram_accounts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();