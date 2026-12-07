-- =========================================================
-- 030_bid_deposit.sql — Bid deposit model
--
-- Instead of blocking the full bid amount, block a small
-- deposit to prove bidder is serious. Rest is paid on win.
-- =========================================================

ALTER TABLE auction_settings
  ADD COLUMN IF NOT EXISTS bid_deposit_amount numeric(10,2) NOT NULL DEFAULT 100;
