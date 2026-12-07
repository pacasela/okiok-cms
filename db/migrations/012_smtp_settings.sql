-- SMTP mail settings for email sending
-- Adds SMTP columns to site_settings. Defaults keep current behavior (no mail).
ALTER TABLE site_settings
  ADD COLUMN IF NOT EXISTS smtp_host varchar(255),
  ADD COLUMN IF NOT EXISTS smtp_port integer DEFAULT 587,
  ADD COLUMN IF NOT EXISTS smtp_secure varchar(16) DEFAULT 'STARTTLS',
  ADD COLUMN IF NOT EXISTS smtp_user varchar(255),
  ADD COLUMN IF NOT EXISTS smtp_pass text,
  ADD COLUMN IF NOT EXISTS smtp_from_email varchar(255),
  ADD COLUMN IF NOT EXISTS smtp_from_name varchar(255),
  ADD COLUMN IF NOT EXISTS mail_enabled boolean NOT NULL DEFAULT false;
