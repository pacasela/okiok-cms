-- =========================================================
-- 006_messages.sql — Messages, Support tickets, Attachments, Notifications
--
-- Extends the existing conversations/messages schema (001) rather than
-- recreating it. Adds support for conversation types (personal / order /
-- support), admin senders, attachments, notifications and per-user
-- notification channel settings.
--
-- Important: applied to a live DB. All changes are additive/idempotent.
-- =========================================================

-- ---------------------------------------------------------
-- 1. CONVERSATIONS: extend with type / support / order columns
-- ---------------------------------------------------------
ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS conversation_type text NOT NULL DEFAULT 'personal'
    CHECK (conversation_type IN ('personal', 'order', 'support')),
  ADD COLUMN IF NOT EXISTS order_id uuid,
  ADD COLUMN IF NOT EXISTS is_support boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS subject text,
  ADD COLUMN IF NOT EXISTS ticket_status text NOT NULL DEFAULT 'open'
    CHECK (ticket_status IN ('open', 'answered', 'closed'));

-- buyer_id is required for listing conversations but a support ticket may be
-- created by a user who isn't a "buyer" of a listing, so relax it to NULL.
ALTER TABLE conversations ALTER COLUMN buyer_id DROP NOT NULL;
-- seller_id is NOT NULL in the base schema; support tickets have no seller,
-- so relax it as well.
ALTER TABLE conversations ALTER COLUMN seller_id DROP NOT NULL;

-- Indexes for the new query patterns
CREATE INDEX IF NOT EXISTS idx_conversations_type ON conversations(conversation_type);
CREATE INDEX IF NOT EXISTS idx_conversations_support_status ON conversations(is_support, ticket_status);
CREATE INDEX IF NOT EXISTS idx_conversations_order ON conversations(order_id);

-- ---------------------------------------------------------
-- 2. MESSAGES: add sender_type so admins can reply to support tickets
-- ---------------------------------------------------------
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS sender_type text NOT NULL DEFAULT 'user'
    CHECK (sender_type IN ('user', 'admin'));

-- ---------------------------------------------------------
-- 3. ATTACHMENTS: files attached to a message
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid REFERENCES messages(id) ON DELETE CASCADE,
  file_path text NOT NULL,
  file_name text NOT NULL,
  mime_type text DEFAULT '',
  size int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_attachments_message ON attachments(message_id);

-- ---------------------------------------------------------
-- 4. NOTIFICATIONS: in-app notifications (badge + list)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  type varchar(50) NOT NULL DEFAULT 'message',
  title text NOT NULL DEFAULT '',
  message text NOT NULL DEFAULT '',
  link text DEFAULT '',
  read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read, created_at DESC);

-- ---------------------------------------------------------
-- 5. NOTIFICATION SETTINGS: per-user channel toggles
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS notification_settings (
  user_id uuid PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  email boolean NOT NULL DEFAULT true,
  telegram boolean NOT NULL DEFAULT false,
  site boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------
-- 6. GLOBAL ADMIN NOTIFICATION CHANNEL TOGGLES (singleton row)
-- ---------------------------------------------------------
-- Stored in site_settings.json? No — a dedicated tiny table keeps it clean
-- and avoids touching the existing singleton PATCH handler.
CREATE TABLE IF NOT EXISTS global_notification_settings (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  admin_email boolean NOT NULL DEFAULT true,
  admin_telegram boolean NOT NULL DEFAULT false,
  admin_site boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO global_notification_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;