/*
# Email verification on registration (task 3)

Adds email-verification columns to `profiles`. Existing users must be treated
as already verified, so we default the column to `true` for current rows and
flip the default to `false` only for newly created profiles (the code sets the
flag explicitly, so this mainly affects safety for rows created without the
flag being specified).

New columns:
  - email_verified            boolean   — whether the email is confirmed
  - email_verified_at         timestamptz — when it was confirmed (nullable)
  - verification_code         varchar   — the current 6-digit code (nullable)
  - verification_code_expires_at timestamptz — code expiry (nullable)
  - verification_attempts     int       — number of verification attempts
*/

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS email_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS email_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS verification_code varchar(8),
  ADD COLUMN IF NOT EXISTS verification_code_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS verification_attempts int NOT NULL DEFAULT 0;

-- Treat all pre-existing users as verified (they registered before email
-- verification existed and must not be locked out).
UPDATE profiles SET email_verified = true WHERE email_verified = false;

-- New rows default to unverified (the server sets the explicit value; the
-- default protects against any INSERT that omits the column).
ALTER TABLE profiles ALTER COLUMN email_verified SET DEFAULT false;

-- Admin toggle "require email verification at registration". Off by default so
-- current behavior is preserved (registration without confirmation).
ALTER TABLE site_settings
  ADD COLUMN IF NOT EXISTS require_email_verification boolean NOT NULL DEFAULT false;