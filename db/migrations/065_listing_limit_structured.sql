-- 065_listing_limit_structured.sql
-- Добавляет структурированное поле лимита объявлений в paid_services.
-- Раньше лимит хранился только в текстовом описании тарифа, что недостаточно
-- для бизнес-логики (проверка лимита компании при публикации).

-- 1. Добавляем колонку (идемпотентно)
ALTER TABLE paid_services
  ADD COLUMN IF NOT EXISTS listing_limit integer;

COMMENT ON COLUMN paid_services.listing_limit IS
  'Максимальное количество активных объявлений компании при данном тарифе. '
  'NULL = безлимит. Заполняется из описания тарифа.';

-- 2. Заполняем известные значения из описаний тарифов.
-- pkg_basic: «до 50 объявлений»
UPDATE paid_services SET listing_limit = 50 WHERE code = 'pkg_basic' AND listing_limit IS NULL;
-- co_unlimited: «неограниченное количество»
UPDATE paid_services SET listing_limit = NULL WHERE code = 'co_unlimited';

-- 3. Отключаем старые лимиты для физических лиц (individual).
-- Не удаляем записи — сохраняем для аудита.
UPDATE listing_limits SET is_active = false WHERE target = 'individual';

-- 4. Отключаем company listing_limits, так как лимит теперь определяется тарифом.
-- Сохраняем записи для совместимости и аудита.
-- UPDATE listing_limits SET is_active = false WHERE target = 'company';

-- ВОПРОС ДЛЯ ВЛАДЕЛЬЦА ПРОДУКТА:
-- Тарифы pkg_advanced и pkg_premium не содержат явного числового лимита в описании.
-- Их listing_limit оставлен NULL (безлимит) до уточнения.
-- Если у них должен быть конкретный лимит, установите его вручную:
--   UPDATE paid_services SET listing_limit = <N> WHERE code = 'pkg_advanced';
--   UPDATE paid_services SET listing_limit = <N> WHERE code = 'pkg_premium';
