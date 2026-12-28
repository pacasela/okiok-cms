-- =========================================================
-- 113_support_desk.sql — OkiOk Support (staff mobile app)
--
-- Extends the existing support-ticket substrate (conversations with
-- is_support = true + messages) instead of creating a parallel ticket model:
--   * senior_operator staff role;
--   * full ticket lifecycle statuses (legacy values stay valid);
--   * SLA/lifecycle timestamps;
--   * internal notes on messages (never visible to end users);
--   * granular permission overrides for staff;
--   * staff audit log;
--   * admin action requests with an idempotency guard.
--
-- All changes are additive/idempotent: the migration can be re-applied.
-- =========================================================

-- ---------------------------------------------------------
-- 1. Staff roles: operator / senior_operator / admin
-- ---------------------------------------------------------
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE profiles ADD CONSTRAINT profiles_role_check
  CHECK (role IN ('user', 'business', 'admin', 'operator', 'senior_operator'));

-- ---------------------------------------------------------
-- 2. Ticket lifecycle
--    new → open → in_progress → waiting_user / waiting_admin
--        → resolved → closed
--    'answered' is kept for rows created by older clients.
-- ---------------------------------------------------------
ALTER TABLE conversations DROP CONSTRAINT IF EXISTS conversations_ticket_status_check;
ALTER TABLE conversations ADD CONSTRAINT conversations_ticket_status_check
  CHECK (ticket_status IN (
    'new', 'open', 'in_progress', 'answered',
    'waiting_user', 'waiting_admin', 'resolved', 'closed'
  ));

ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS due_at timestamptz,
  ADD COLUMN IF NOT EXISTS first_response_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_staff_reply_at timestamptz,
  ADD COLUMN IF NOT EXISTS resolved_at timestamptz,
  ADD COLUMN IF NOT EXISTS closed_at timestamptz,
  ADD COLUMN IF NOT EXISTS reopened_count int NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_conversations_support_assigned
  ON conversations(assigned_operator_id, ticket_status) WHERE is_support;
CREATE INDEX IF NOT EXISTS idx_conversations_support_priority
  ON conversations(ticket_priority, ticket_status) WHERE is_support;
CREATE INDEX IF NOT EXISTS idx_conversations_support_due
  ON conversations(due_at) WHERE is_support;

-- ---------------------------------------------------------
-- 3. Internal notes
--    A message with is_internal = true is staff-only. Every end-user
--    query in the API must filter it out (see server/routes/chats.js).
-- ---------------------------------------------------------
ALTER TABLE messages ADD COLUMN IF NOT EXISTS is_internal boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS idx_messages_internal
  ON messages(conversation_id, is_internal);

-- ---------------------------------------------------------
-- 4. Granular permission overrides
--    Role defaults live in server/permissions.js; this table only stores
--    per-employee grants/revokes on top of them.
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS staff_permission_overrides (
  profile_id uuid PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  grants jsonb NOT NULL DEFAULT '[]'::jsonb,
  revokes jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------
-- 5. Staff audit log
--    Every privileged mutation performed from the support app writes a row.
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS staff_audit_log (
  id bigserial PRIMARY KEY,
  actor_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  actor_role text,
  action text NOT NULL,
  entity_type text,
  entity_id text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_staff_audit_actor
  ON staff_audit_log(actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_staff_audit_entity
  ON staff_audit_log(entity_type, entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_staff_audit_created
  ON staff_audit_log(created_at DESC);

-- ---------------------------------------------------------
-- 6. Admin action requests (approval workflow)
--    Always bound to a support ticket. `idempotency_key` is unique so a
--    retried mobile request cannot create a second money-moving request,
--    and the status transition pending → executing is the execution guard.
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS admin_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  action_type text NOT NULL CHECK (action_type IN (
    'refund_payment', 'payment_status_change',
    'balance_credit', 'balance_debit',
    'unblock_account', 'other'
  )),
  target_user_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  payment_id uuid REFERENCES payment_transactions(id) ON DELETE SET NULL,
  amount numeric(12,2),
  direction text CHECK (direction IN ('credit', 'debit')),
  params jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN (
    'pending', 'executing', 'approved', 'rejected', 'executed', 'failed', 'cancelled'
  )),
  requested_by uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  reviewed_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  review_comment text,
  executed_at timestamptz,
  execution_result jsonb,
  idempotency_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_admin_requests_status
  ON admin_requests(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_requests_ticket
  ON admin_requests(ticket_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_requests_requester
  ON admin_requests(requested_by, created_at DESC);

-- Defence in depth for balance operations: one ledger entry per request.
CREATE UNIQUE INDEX IF NOT EXISTS uq_order_transactions_admin_request_ref
  ON order_transactions(reference) WHERE reference LIKE 'admin_request:%';
