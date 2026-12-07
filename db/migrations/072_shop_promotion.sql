-- 072: платная реклама магазинов («Шопы (Магазины)» на главной).
--
-- Покупка идёт через обычную услугу paid_services (код co_shop_promo) и
-- существующий /api/services/buy-company: баланс списывается атомарно,
-- заказ попадает в company_service_orders. Эта таблица хранит только
-- активное размещение и состояние ротации.
--
-- Ротация: первыми показываются не более 2 компаний, у которых last_shown_at
-- заполнен раньше всех (или ещё пустой). Остальные компании тоже остаются
-- в выдаче — они идут после продвигаемых в обычном порядке очереди.

CREATE TABLE IF NOT EXISTS company_shop_promotions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL UNIQUE REFERENCES companies(id) ON DELETE CASCADE,
  order_id      uuid REFERENCES company_service_orders(id) ON DELETE SET NULL,
  user_id       uuid REFERENCES profiles(id) ON DELETE SET NULL,
  starts_at     timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  last_shown_at timestamptz,
  show_count    integer NOT NULL DEFAULT 0,
  status        text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'expired', 'cancelled')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_shop_promotions_active
  ON company_shop_promotions (status, expires_at);
CREATE INDEX IF NOT EXISTS idx_shop_promotions_rotation
  ON company_shop_promotions (status, last_shown_at);

-- Услуга добавляется в общий каталог. Если администратор уже менял цену
-- или название — миграция их не перезаписывает.
INSERT INTO paid_services
  (code, name, description, price, currency, duration_days, type, is_active, sort_order, target)
VALUES
  ('co_shop_promo',
   'Реклама магазина на главной',
   'Магазин среди первых в блоке «Шопы (Магазины)» с бейджем «Продвигаемый магазин». Показ ротируется среди других участников.',
   990, 'RUB', 14, 'boost', true, 90, 'company')
ON CONFLICT (code) DO NOTHING;
