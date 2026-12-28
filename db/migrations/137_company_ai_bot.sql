-- =========================================================
-- 137_company_ai_bot.sql — платный AI-помощник магазина в чате
--
-- 1) company_ai_bots — настройки бота одной строкой на компанию:
--    включён/выключен, имя, приветствие, произвольные инструкции
--    владельца, фраза-заглушка и уведомлять ли владельца об ошибках.
-- 2) messages.is_ai — сообщение сгенерировал бот (для бейджа «AI» в
--    чате); sender_id при этом остаётся реальным продавцом компании,
--    чтобы работали существующие проверки доступа и уведомления.
-- 3) Услуга «AI-помощник в чате» в каталоге paid_services: покупка
--    идёт существующим путём company_service_orders (баланс, промокод,
--    срок действия), отдельных платежей не добавляем.
-- =========================================================

BEGIN;

CREATE TABLE IF NOT EXISTS company_ai_bots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL UNIQUE REFERENCES companies(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  name text NOT NULL DEFAULT 'AI-помощник',
  greeting text NOT NULL DEFAULT '',
  instructions text NOT NULL DEFAULT '',
  fallback text NOT NULL DEFAULT '',
  notify_owner boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS is_ai boolean NOT NULL DEFAULT false;

-- Частичный индекс: нужен для лимитов бота на диалог и статистики,
-- обычные сообщения (is_ai = false) в него не попадают.
CREATE INDEX IF NOT EXISTS idx_messages_ai
  ON messages (conversation_id, created_at)
  WHERE is_ai = true;

INSERT INTO paid_services
  (code, name, description, price, currency, duration_days, type, target, is_active, sort_order)
VALUES
  ('co_ai_bot', 'AI-помощник в чате',
   'Автоответы от лица магазина на базе GigaChat: свои инструкции, тон, приветствие и уведомления владельцу.',
   499, 'RUB', 30, 'subscription', 'company', true, 80)
ON CONFLICT (code) DO NOTHING;

COMMIT;
