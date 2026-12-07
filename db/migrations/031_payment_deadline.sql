-- =========================================================
-- 031_payment_deadline.sql — 24h grace period for winner to pay
--
-- Adds payment_deadline to auctions and a new status
-- 'pending_payment' for when the winner has 24h to top up.
-- =========================================================

-- New status for the winner-pays-phase.
ALTER TABLE auctions
  ADD COLUMN IF NOT EXISTS payment_deadline timestamptz;

-- Update the CHECK constraint to include the new status.
ALTER TABLE auctions DROP CONSTRAINT IF EXISTS auctions_status_check;
ALTER TABLE auctions
  ADD CONSTRAINT auctions_status_check
    CHECK (status IN ('pending','active','completed','cancelled','expired','failed_reserve','pending_payment'));
