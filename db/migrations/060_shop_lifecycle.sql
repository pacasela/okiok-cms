-- =========================================================
-- 060_shop_lifecycle.sql — жизненный цикл шопсов
--
-- Две вещи, которых до сих пор не было:
--
--   1. «Нет в наличии» у шопсов компаний. Товар закончился, но
--      ролик продолжает работать как витрина: магазин остаётся в
--      ленте, карточка товара помечается, кнопка связи скрыта.
--      Флаг обратим — вернуть товар можно одним действием.
--
--   2. Срок жизни личного шопса — 14 дней вместо 24 часов, с
--      напоминанием за 3 дня и автоудалением.
--
-- Идемпотентно: ADD COLUMN IF NOT EXISTS и CREATE INDEX IF NOT EXISTS.
-- =========================================================

-- ---------------------------------------------------------
-- 1. «Нет в наличии» у шопсов компаний
-- ---------------------------------------------------------
-- Только у company_stories: личные шопсы живут 14 дней и по
-- истечении удаляются целиком, отдельного состояния у них нет.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'company_stories' AND column_name = 'is_out_of_stock'
  ) THEN
    ALTER TABLE company_stories ADD COLUMN is_out_of_stock boolean NOT NULL DEFAULT false;
  END IF;
END $$;

-- Шопс без товара не может быть «нет в наличии»: пометка относится
-- к карточке товара под роликом. Сбрасываем флаг, если товар отвязан.
UPDATE company_stories
   SET is_out_of_stock = false
 WHERE is_out_of_stock AND listing_id IS NULL;

-- ---------------------------------------------------------
-- 2. Напоминание об окончании срока личного шопса
-- ---------------------------------------------------------
-- expiry_notified_at хранит момент, когда напоминание ушло: без него
-- ежедневный обход слал бы одно и то же уведомление трое суток
-- подряд, а пользователь всё равно не отвечает.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'user_stories' AND column_name = 'expiry_notified_at'
  ) THEN
    ALTER TABLE user_stories ADD COLUMN expiry_notified_at timestamptz;
  END IF;
END $$;

-- Обход ищет «скоро истечёт», поэтому нужен индекс по сроку.
-- Частичный: строки с NULL не попадают в индекс вовсе, а таких
-- (просмотренные и продлённые) большинство.
CREATE INDEX IF NOT EXISTS idx_user_stories_expiry
  ON user_stories (expires_at)
  WHERE expiry_notified_at IS NULL;

-- Автоудаление просроченных: тот же индекс покрывает и выборку
-- «expires_at < now()».
CREATE INDEX IF NOT EXISTS idx_user_stories_active_expiry
  ON user_stories (expires_at)
  WHERE is_active = true;