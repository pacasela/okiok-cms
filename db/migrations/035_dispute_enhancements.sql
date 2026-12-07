-- 035: Enhanced dispute system
-- - Add opened_by, assigned_to, escalated_to, escalated_at, notes
-- - Extend status check to include 'escalated'
-- - Allow disputes for active auctions (pending_payment, awaiting_ship, etc.)

ALTER TABLE disputes
  ADD COLUMN IF NOT EXISTS opened_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS assigned_to uuid REFERENCES profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS escalated_to uuid REFERENCES profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS escalated_at timestamptz,
  ADD COLUMN IF NOT EXISTS notes text DEFAULT '';

ALTER TABLE disputes DROP CONSTRAINT IF EXISTS disputes_status_check;
ALTER TABLE disputes ADD CONSTRAINT disputes_status_check
  CHECK (status IN ('open','pending','escalated','resolved'));

CREATE INDEX IF NOT EXISTS idx_disputes_opened_by ON disputes(opened_by);
CREATE INDEX IF NOT EXISTS idx_disputes_assigned_to ON disputes(assigned_to);
