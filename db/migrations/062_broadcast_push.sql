-- 062_broadcast_push.sql — рассылки перестают быть Telegram-фичеймой
--
-- Рассылка из админки была реализована внутри Telegram-модуля и ходила
-- только в Telegram. Теперь каналов два, и push — основной: у Telegram
-- своя аудитория и своя доставка, но адресатов у рассылки общие.
--
-- Все telegram_*-таблицы на момент миграции пусты (проверено на проде),
-- поэтому переименование безопасно, а данные удаляются осознанно:
-- шаблонов, триггеров и журнала доставки в них не было.
--
-- MAX (max_* в notification_settings) НЕ трогаем — это отдельный канал,
-- к Telegram отношения не имеет.

-- ── Таблицы, которые остаются, но становятся нейтральными ──────────────
ALTER TABLE telegram_broadcasts RENAME TO broadcasts;
ALTER TABLE telegram_broadcast_recipients RENAME TO broadcast_recipients;

ALTER INDEX IF EXISTS idx_telegram_broadcasts_status RENAME TO idx_broadcasts_status;
ALTER INDEX IF EXISTS idx_telegram_br_broadcast RENAME TO idx_br_broadcast;
ALTER INDEX IF EXISTS idx_telegram_br_status RENAME TO idx_br_status;

-- Каналы рассылки. По умолчанию push: Telegram из проекта уходит,
-- и оставлять его как единственный вариант значило бы убрать рассылку целиком.
ALTER TABLE broadcasts
  ADD COLUMN IF NOT EXISTS channels jsonb NOT NULL DEFAULT '["push"]'::jsonb;

ALTER TABLE broadcasts
  ADD COLUMN IF NOT EXISTS push_sent_count int NOT NULL DEFAULT 0;

-- У получателя теперь два независимых исхода. status/sent_at/error остались
-- telegram-совместимыми и значат канал telegram, чтобы старая статистика
-- не поехала; push-свои колонки считаются отдельно.
ALTER TABLE broadcast_recipients
  ADD COLUMN IF NOT EXISTS push_status text NOT NULL DEFAULT 'pending'
    CHECK (push_status IN ('pending','sent','failed','skipped','none'));

ALTER TABLE broadcast_recipients
  ADD COLUMN IF NOT EXISTS push_sent_at timestamptz;

ALTER TABLE broadcast_recipients
  ADD COLUMN IF NOT EXISTS push_error text DEFAULT '';

COMMENT ON COLUMN broadcasts.channels IS
  'Массив каналов рассылки: ["push", "telegram", "max"].';
COMMENT ON COLUMN broadcast_recipients.push_status IS
  'Исход доставки по push: pending/sent/failed/skipped/none (нет токена).';

-- ── Таблицы, удаляемые вместе с Telegram ───────────────────────────────
-- accounts: привязка аккаунтов пользователей к Telegram — 0 строк
-- templates: шаблоны рассылок — 0 строк
-- triggers: автосрабатывания по событиям — 0 строк
-- delivery_log: журнал доставок — 0 строк
DROP TABLE IF EXISTS telegram_delivery_log;
DROP TABLE IF EXISTS telegram_triggers;
DROP TABLE IF EXISTS telegram_templates;
DROP TABLE IF EXISTS telegram_accounts;

-- ── Настройки уведомлений: убираем Telegram-канал ───────────────────────
ALTER TABLE notification_settings
  DROP COLUMN IF EXISTS telegram;
ALTER TABLE notification_settings
  DROP COLUMN IF EXISTS telegram_chat_id;

-- Колонку categories НЕ трогаем: она хранит подписку на категории рассылки
-- (в том числе marketing) и используется отбором аудитории. К Telegram
-- она отношения не имеет, несмотря на то, что была заведена вместе с ним.