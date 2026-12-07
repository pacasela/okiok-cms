-- 085: независимая ротация обычных магазинов в блоке «Шопы» на главной.
--
-- Продвигаемые магазины ротируются отдельно через company_shop_promotions.
-- Обычные магазины должны меняться местами между посещениями независимо от
-- наличия/отсутствия рекламы, поэтому для них заводится своё состояние.
-- Таблица не дублирует промо: компания с активным продвижением в обычную
-- ротацию не попадает, а после окончания promoted-срока автоматически
-- возвращается в неё.

CREATE TABLE IF NOT EXISTS company_shop_rotation (
  company_id    uuid PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  last_shown_at timestamptz,
  show_count    integer NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_shop_rotation_order
  ON company_shop_rotation (last_shown_at ASC NULLS FIRST);
