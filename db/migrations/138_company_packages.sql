-- =========================================================
-- 138_company_packages.sql — компании: только пакеты, без поштучных услуг
--
-- 1) company_service_orders.parent_order_id — связь дочерней услуги
--    (входит в пакет) с заказом пакета. Дочерние заказы создаются с
--    price = 0 и не показываются в кабинете как отдельные услуги;
--    если у компании уже был активный заказ этой услуги (в т.ч. легаси),
--    он привязывается к пакету и продлевается до срока пакета.
-- 2) Актуальный состав/цены/описания пакетов:
--      pkg_basic    990 ₽ / 30 дн, до 50 объявлений, ускоренная проверка,
--                   поднятие в топ ×2, выделение ×3;
--      pkg_advanced 2490 ₽ / 30 дн, безлимит объявлений, ускоренная проверка,
--                   VIP-магазин, SEO-ссылка, AI-помощник в чате,
--                   реклама магазина на главной, бусты ×2/×3;
--      pkg_premium  4990 ₽ / 30 дн, всё из «Продвинутый» + премиум-витрина,
--                   расширенная аналитика, приоритет в каталоге.
--    Поштучные услуги (target = 'company') остаются строками paid_services
--    как внутренние дочерние услуги пакетов и в публичный каталог не входят.
--    Домены (co_domain_rent / co_domain_buy) продаются отдельным разделом
--    «Свой адрес магазина».
-- =========================================================

BEGIN;

ALTER TABLE company_service_orders
  ADD COLUMN IF NOT EXISTS parent_order_id uuid
    REFERENCES company_service_orders(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_cso_parent_order
  ON company_service_orders (parent_order_id)
  WHERE parent_order_id IS NOT NULL;

INSERT INTO paid_services
  (code, name, description, price, currency, duration_days, type, target,
   is_active, sort_order, listing_limit, requires_slug)
VALUES
  ('pkg_basic', 'Базовый',
   'Ускоренная проверка компании, поднятие в топ (×2), выделение цветом (×3), до 50 объявлений.',
   990, 'RUB', 30, 'subscription', 'package', true, 10, 50, false),
  ('pkg_advanced', 'Продвинутый',
   'Всё из «Базовый» + безлимит объявлений, VIP-магазин, SEO-ссылка, AI-помощник в чате и реклама магазина на главной.',
   2490, 'RUB', 30, 'subscription', 'package', true, 11, NULL, false),
  ('pkg_premium', 'Премиум',
   'Всё из «Продвинутый» + премиум-витрина, расширенная аналитика и приоритет в каталоге магазинов.',
   4990, 'RUB', 30, 'subscription', 'package', true, 12, NULL, false)
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  price = EXCLUDED.price,
  currency = EXCLUDED.currency,
  duration_days = EXCLUDED.duration_days,
  type = EXCLUDED.type,
  target = EXCLUDED.target,
  is_active = EXCLUDED.is_active,
  sort_order = EXCLUDED.sort_order,
  listing_limit = EXCLUDED.listing_limit,
  requires_slug = EXCLUDED.requires_slug,
  updated_at = now();

COMMIT;
