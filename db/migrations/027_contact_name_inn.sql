-- Adds contact_name and contact_inn to site_settings for the contacts page.
ALTER TABLE site_settings
  ADD COLUMN IF NOT EXISTS contact_name text NOT NULL DEFAULT 'ИП Кушнир Сергей Олегович',
  ADD COLUMN IF NOT EXISTS contact_inn text NOT NULL DEFAULT '986600174520';
