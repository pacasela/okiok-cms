-- Глобальный включатель услуги поддоменов магазинов (покупка/аренда).
-- При shop_domains_enabled = false услуга не фигурирует во фронтенде,
-- а покупка/одобрение запрещены на бэкенде (settings.js / userServices.js / admin.js).
ALTER TABLE site_settings
  ADD COLUMN IF NOT EXISTS shop_domains_enabled boolean NOT NULL DEFAULT true;
