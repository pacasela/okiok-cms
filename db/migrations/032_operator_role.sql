-- Migration 032: Add operator role + support ticket assignment
-- Operators can handle support tickets, view balances, resolve disputes

-- 1. Add 'operator' to the role check constraint
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE profiles ADD CONSTRAINT profiles_role_check
  CHECK (role IN ('user','business','admin','operator'));

-- 2. Add assigned operator to support tickets
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS assigned_operator_id uuid REFERENCES profiles(id);
CREATE INDEX IF NOT EXISTS idx_conversations_assigned_operator ON conversations(assigned_operator_id);

-- 3. Add priority level to support tickets
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS ticket_priority text DEFAULT 'normal'
  CHECK (ticket_priority IN ('low','normal','high','urgent'));

-- 4. Add category to support tickets for routing
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS ticket_category text DEFAULT 'general';
