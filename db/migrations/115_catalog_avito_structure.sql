-- 115: Приведение каталога к «авито-виду».
-- A. Электроника: ровно те подразделы, что нужны пользователю, без дублей.
-- B. Недвижимость: фильтры (комнаты, площадь, этаж, тип дома, ремонт и т.д.).
-- Все операции идемпотентны и не удаляют объявления (на момент миграции их 0).

-- ==========================================================================
-- A. ЭЛЕКТРОНИКА
-- ==========================================================================

-- Телефоны и Компьютеры становятся подкатегориями Электроники.
UPDATE categories
   SET parent_id = (SELECT id FROM categories WHERE slug = 'electronics'),
       sort_order = 1
 WHERE slug = 'phones';

UPDATE categories
   SET name = 'Компьютеры и ноутбуки',
       parent_id = (SELECT id FROM categories WHERE slug = 'electronics'),
       sort_order = 2
 WHERE slug = 'computers';

-- ТВ и аудио
INSERT INTO categories (name, slug, icon, parent_id, sort_order)
SELECT 'ТВ и аудио', 'electronics-av', 'Tv', id, 3 FROM categories WHERE slug = 'electronics'
ON CONFLICT (slug) DO NOTHING;

UPDATE categories
   SET parent_id = (SELECT id FROM categories WHERE slug = 'electronics-av'),
       sort_order = CASE slug
         WHEN 'electronics-tvs' THEN 1
         WHEN 'electronics-tv' THEN 2
         WHEN 'electronics-audio' THEN 3
         WHEN 'electronics-projectors' THEN 4
         ELSE sort_order END
 WHERE slug IN ('electronics-tvs', 'electronics-tv', 'electronics-audio', 'electronics-projectors');

-- Фото и видео
UPDATE categories SET name = 'Фото и видео', sort_order = 4 WHERE slug = 'electronics-photo';

-- Бытовая техника: кухонная/домашняя техника и техника из «Дома и сада».
INSERT INTO categories (name, slug, icon, parent_id, sort_order)
SELECT 'Бытовая техника', 'electronics-appliances', 'WashingMachine', id, 5 FROM categories WHERE slug = 'electronics'
ON CONFLICT (slug) DO NOTHING;

UPDATE categories
   SET parent_id = (SELECT id FROM categories WHERE slug = 'electronics-appliances')
 WHERE slug IN ('electronics-kitchen', 'electronics-home', 'home-appliances');

-- Умный дом: две дублирующиеся ветки сводим к одной.
UPDATE categories SET name = 'Умный дом' WHERE slug = 'electronics-smart-home';
UPDATE categories
   SET parent_id = (SELECT id FROM categories WHERE slug = 'electronics-appliances')
 WHERE slug = 'electronics-smart-home';
DELETE FROM categories
 WHERE slug = 'electronics-smart'
   AND NOT EXISTS (SELECT 1 FROM listings l WHERE l.category_id = categories.id)
   AND NOT EXISTS (SELECT 1 FROM categories c WHERE c.parent_id = categories.id);

-- Игры и приставки
UPDATE categories SET name = 'Игры и приставки', sort_order = 6 WHERE slug = 'electronics-consoles';

-- Климат и генераторы
UPDATE categories SET name = 'Климат и генераторы', sort_order = 7 WHERE slug = 'electronics-climate';

-- Прочая электроника
UPDATE categories SET sort_order = 8 WHERE slug = 'electronics-other';

-- Мониторы логичнее держать в «Компьютерах и ноутбуках».
UPDATE categories
   SET parent_id = (SELECT id FROM categories WHERE slug = 'computers'),
       sort_order = 50
 WHERE slug = 'electronics-monitors';

-- ==========================================================================
-- B. НЕДВИЖИМОСТЬ: фильтры
-- ==========================================================================
INSERT INTO category_filters
  (category_id, key, label, type, options, unit, is_required, is_filterable, sort_order, scope)
SELECT c.id, v.key, v.label, v.type, v.options, v.unit, false, true, v.sort_order, 'subtree'
FROM categories c
JOIN (VALUES
  -- Квартиры (и подтипы)
  ('realty-flats', 'rooms',       'Комнат',        'select', '[{"label":"Студия","value":"studio"},{"label":"1","value":"1"},{"label":"2","value":"2"},{"label":"3","value":"3"},{"label":"4","value":"4"},{"label":"5+","value":"5plus"}]'::jsonb, NULL, 10),
  ('realty-flats', 'area',        'Площадь',       'range',  '[]'::jsonb, 'м²', 20),
  ('realty-flats', 'floor',       'Этаж',          'range',  '[]'::jsonb, NULL, 30),
  ('realty-flats', 'floors',      'Этажей в доме', 'range',  '[]'::jsonb, NULL, 40),
  ('realty-flats', 'house_type',  'Тип дома',      'select', '[{"label":"Панельный","value":"panel"},{"label":"Кирпичный","value":"brick"},{"label":"Монолитный","value":"monolith"},{"label":"Блочный","value":"block"},{"label":"Деревянный","value":"wood"},{"label":"Другой","value":"other"}]'::jsonb, NULL, 50),
  ('realty-flats', 'repair',      'Ремонт',        'select', '[{"label":"Без ремонта","value":"none"},{"label":"Косметический","value":"cosmetic"},{"label":"Евроремонт","value":"euro"},{"label":"Дизайнерский","value":"designer"}]'::jsonb, NULL, 60),
  ('realty-flats', 'furniture',   'Мебель',        'checkbox', '[]'::jsonb, NULL, 70),
  ('realty-flats', 'balcony',     'Балкон',        'select', '[{"label":"Балкон","value":"balcony"},{"label":"Лоджия","value":"loggia"},{"label":"Нет","value":"none"}]'::jsonb, NULL, 80),

  -- Дома (и подтипы)
  ('realty-houses', 'rooms',       'Комнат',     'select', '[{"label":"1","value":"1"},{"label":"2","value":"2"},{"label":"3","value":"3"},{"label":"4","value":"4"},{"label":"5+","value":"5plus"}]'::jsonb, NULL, 10),
  ('realty-houses', 'area',        'Площадь',    'range',  '[]'::jsonb, 'м²', 20),
  ('realty-houses', 'land_area',   'Участок',    'range',  '[]'::jsonb, 'сот.', 30),
  ('realty-houses', 'floors',      'Этажей',     'range',  '[]'::jsonb, NULL, 40),
  ('realty-houses', 'house_type',  'Материал',   'select', '[{"label":"Кирпич","value":"brick"},{"label":"Дерево","value":"wood"},{"label":"Газоблок","value":"gas-block"},{"label":"Брус","value":"timber"},{"label":"Каркас","value":"frame"}]'::jsonb, NULL, 50),
  ('realty-houses', 'year',        'Год постройки', 'range', '[]'::jsonb, NULL, 60),

  -- Земля (и подтипы)
  ('realty-land', 'land_area', 'Площадь', 'range', '[]'::jsonb, 'сот.', 10),
  ('realty-land', 'purpose',   'Назначение', 'select', '[{"label":"ИЖС","value":"izhs"},{"label":"Садоводство","value":"garden"},{"label":"Сельхоз","value":"agro"},{"label":"Коммерческое","value":"commercial"}]'::jsonb, NULL, 20),

  -- Коммерческая недвижимость (и подтипы)
  ('realty-commercial', 'area',            'Площадь', 'range',  '[]'::jsonb, 'м²', 10),
  ('realty-commercial', 'floor',           'Этаж',    'range',  '[]'::jsonb, NULL, 20),
  ('realty-commercial', 'commercial_type', 'Тип',     'select', '[{"label":"Офис","value":"office"},{"label":"Торговое","value":"retail"},{"label":"Склад","value":"warehouse"},{"label":"Производство","value":"industrial"},{"label":"Готовый бизнес","value":"ready"}]'::jsonb, NULL, 30),

  -- Гаражи и машиноместа
  ('realty-garage', 'area',        'Площадь', 'range',  '[]'::jsonb, 'м²', 10),
  ('realty-garage', 'garage_type', 'Тип',     'select', '[{"label":"Гараж","value":"garage"},{"label":"Машиноместо","value":"parking"}]'::jsonb, NULL, 20)
) AS v(slug, key, label, type, options, unit, sort_order)
  ON c.slug = v.slug
ON CONFLICT (category_id, key) DO NOTHING;
