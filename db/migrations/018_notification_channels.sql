-- =========================================================
-- 018_notification_channels.sql — Этап 2: Telegram-каналы уведомлений
--
-- Добавляет:
--   * notification_settings.categories (jsonb) — детальные настройки
--     Telegram-уведомлений по категориям.
--   * telegram_templates — шаблоны сообщений.
--   * telegram_broadcasts + telegram_broadcast_recipients — рассылки.
--   * telegram_triggers — автоматические триггеры событий (с cooldown).
--   * telegram_delivery_log — лог всех отправок (для антиспама и аудита).
--   * admin_notification_settings — настройки уведомлений администратора.
--
-- Всё идемпотентно и безопасно для live-БД.
-- =========================================================

-- ---------------------------------------------------------
-- 1. NOTIFICATION SETTINGS — категории уведомлений (jsonb)
-- ---------------------------------------------------------
ALTER TABLE notification_settings
  ADD COLUMN IF NOT EXISTS categories jsonb NOT NULL DEFAULT '{}'::jsonb;

-- ---------------------------------------------------------
-- 2. TELEGRAM TEMPLATES — шаблоны сообщений
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS telegram_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text UNIQUE NOT NULL,
  name text NOT NULL DEFAULT '',
  category text NOT NULL DEFAULT 'general',
  subject text NOT NULL DEFAULT '',
  body text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  is_system boolean NOT NULL DEFAULT false,
  variables jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Триггер обновления updated_at.
DROP TRIGGER IF EXISTS telegram_templates_set_updated_at ON telegram_templates;
CREATE TRIGGER telegram_templates_set_updated_at
  BEFORE UPDATE ON telegram_templates
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------
-- 3. TELEGRAM BROADCASTS — рассылки
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS telegram_broadcasts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL DEFAULT '',
  audience jsonb NOT NULL DEFAULT '{}'::jsonb,
  category text NOT NULL DEFAULT 'general',
  template_code text,
  message text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','sending','sent','cancelled','failed')),
  created_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  total_recipients int NOT NULL DEFAULT 0,
  sent_count int NOT NULL DEFAULT 0,
  failed_count int NOT NULL DEFAULT 0,
  error text DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_telegram_broadcasts_status ON telegram_broadcasts(status);

-- ---------------------------------------------------------
-- 4. TELEGRAM BROADCAST RECIPIENTS — получатели рассылки
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS telegram_broadcast_recipients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  broadcast_id uuid NOT NULL REFERENCES telegram_broadcasts(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','sent','failed','skipped')),
  telegram_chat_id text DEFAULT '',
  error text DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  UNIQUE (broadcast_id, profile_id)
);

CREATE INDEX IF NOT EXISTS idx_telegram_br_broadcast ON telegram_broadcast_recipients(broadcast_id);
CREATE INDEX IF NOT EXISTS idx_telegram_br_status ON telegram_broadcast_recipients(status);

-- ---------------------------------------------------------
-- 5. TELEGRAM TRIGGERS — автоматические триггеры событий
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS telegram_triggers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text UNIQUE NOT NULL,
  name text NOT NULL DEFAULT '',
  category text NOT NULL DEFAULT 'general',
  template_code text REFERENCES telegram_templates(code),
  is_enabled boolean NOT NULL DEFAULT true,
  cooldown_minutes int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Триггер обновления updated_at.
DROP TRIGGER IF EXISTS telegram_triggers_set_updated_at ON telegram_triggers;
CREATE TRIGGER telegram_triggers_set_updated_at
  BEFORE UPDATE ON telegram_triggers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------
-- 6. TELEGRAM DELIVERY LOG — лог всех отправок
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS telegram_delivery_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid REFERENCES profiles(id) ON DELETE CASCADE,
  telegram_chat_id text DEFAULT '',
  notification_type text DEFAULT '',
  template_code text DEFAULT '',
  message text DEFAULT '',
  status text NOT NULL DEFAULT 'sent'
    CHECK (status IN ('sent','failed','skipped')),
  error text DEFAULT '',
  telegram_message_id text DEFAULT '',
  trigger_code text DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tg_delivery_profile ON telegram_delivery_log(profile_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tg_delivery_status ON telegram_delivery_log(status);
CREATE INDEX IF NOT EXISTS idx_tg_delivery_trigger ON telegram_delivery_log(trigger_code, created_at DESC);

-- ---------------------------------------------------------
-- 7. ADMIN NOTIFICATION SETTINGS — настройки уведомлений админа
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS admin_notification_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL UNIQUE REFERENCES profiles(id) ON DELETE CASCADE,
  categories jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Триггер обновления updated_at.
DROP TRIGGER IF EXISTS admin_notification_settings_set_updated_at ON admin_notification_settings;
CREATE TRIGGER admin_notification_settings_set_updated_at
  BEFORE UPDATE ON admin_notification_settings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();