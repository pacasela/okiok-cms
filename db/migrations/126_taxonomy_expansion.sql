-- 126_taxonomy_expansion.sql
-- Расширение таксономии: климат и генераторы разделены, добавлены
-- генераторы, автозапчасти по типам и маркам, справочники брендов и
-- фильтры (марка авто -> модель, тип детали и т.д.).
--
-- Всё идемпотентно: ON CONFLICT по slug/category_id+key/dict_id+slug.
-- Данные не удаляются, только добавляются/переименовываются.
-- Откат: DELETE FROM category_filters WHERE key IN (...); DELETE FROM categories WHERE slug LIKE 'demo...'; -- см. комментарии секций.

-- =========================================================================
-- Вспомогательные функции (только на время миграции)
-- =========================================================================

CREATE OR REPLACE FUNCTION pg_temp.ensure_category(
  p_slug text, p_name text, p_parent_slug text DEFAULT NULL,
  p_icon text DEFAULT 'Tag', p_sort int DEFAULT 0
) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  v_parent uuid;
  v_id uuid;
BEGIN
  IF p_parent_slug IS NOT NULL THEN
    SELECT id INTO v_parent FROM categories WHERE slug = p_parent_slug;
  END IF;
  INSERT INTO categories (name, slug, icon, parent_id, sort_order, is_active)
  VALUES (p_name, p_slug, p_icon, v_parent, p_sort, true)
  ON CONFLICT (slug) DO UPDATE SET
    name = EXCLUDED.name,
    parent_id = EXCLUDED.parent_id,
    icon = COALESCE(NULLIF(EXCLUDED.icon, 'Tag'), categories.icon),
    is_active = true,
    is_archived = false
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.ensure_filter(
  p_category text, p_key text, p_label text,
  p_type text DEFAULT 'select',
  p_options jsonb DEFAULT '[]'::jsonb,
  p_scope text DEFAULT 'category',
  p_dict_key text DEFAULT NULL,
  p_depends jsonb DEFAULT '[]'::jsonb,
  p_sort int DEFAULT 0,
  p_required boolean DEFAULT false,
  p_show_card boolean DEFAULT true
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_cat uuid;
  v_dict uuid;
BEGIN
  SELECT id INTO v_cat FROM categories WHERE slug = p_category;
  IF v_cat IS NULL THEN
    RETURN;
  END IF;
  IF p_dict_key IS NOT NULL THEN
    SELECT id INTO v_dict FROM catalog_dicts WHERE key = p_dict_key LIMIT 1;
  END IF;
  INSERT INTO category_filters
    (category_id, key, label, type, options, scope, dict_id, depends_on,
     sort_order, is_required, show_in_card)
  VALUES
    (v_cat, p_key, p_label, p_type, p_options, p_scope, v_dict, p_depends,
     p_sort, p_required, p_show_card)
  ON CONFLICT (category_id, key) DO UPDATE SET
    label = EXCLUDED.label,
    type = EXCLUDED.type,
    -- Пустые options не затирают уже настроенные варианты.
    options = CASE WHEN EXCLUDED.options = '[]'::jsonb THEN category_filters.options ELSE EXCLUDED.options END,
    scope = EXCLUDED.scope,
    dict_id = COALESCE(EXCLUDED.dict_id, category_filters.dict_id),
    depends_on = EXCLUDED.depends_on,
    sort_order = EXCLUDED.sort_order,
    is_required = EXCLUDED.is_required,
    show_in_card = EXCLUDED.show_in_card,
    is_archived = false;
END $$;

-- =========================================================================
-- 1. Электроника: климат и генераторы
-- =========================================================================

-- «Климат и генераторы» -> «Климат» (генераторы выносим отдельно).
SELECT pg_temp.ensure_category('electronics-climate', 'Климат', 'electronics', 'Snowflake', 5);
SELECT pg_temp.ensure_category('electronics-generators', 'Генераторы и электростанции', 'electronics', 'Zap', 6);
SELECT pg_temp.ensure_category('electronics-generators-petrol', 'Бензиновые генераторы', 'electronics-generators', 'Fuel', 1);
SELECT pg_temp.ensure_category('electronics-generators-diesel', 'Дизельные генераторы', 'electronics-generators', 'Fuel', 2);
SELECT pg_temp.ensure_category('electronics-generators-inverter', 'Инверторные генераторы', 'electronics-generators', 'Zap', 3);
SELECT pg_temp.ensure_category('electronics-generators-station', 'Электростанции', 'electronics-generators', 'BatteryCharging', 4);
SELECT pg_temp.ensure_category('electronics-generators-parts', 'Запчасти и расходники', 'electronics-generators', 'Wrench', 5);
SELECT pg_temp.ensure_category('electronics-climate-air', 'Очистители воздуха', 'electronics-climate', 'Wind', 5);

-- Климат: общие поля для всего поддерева.
SELECT pg_temp.ensure_filter('electronics-climate', 'brand', 'Бренд', 'text', '[]', 'subtree', NULL, '[]', 1);
SELECT pg_temp.ensure_filter('electronics-climate', 'condition', 'Состояние', 'select',
  '[{"label":"Новое","value":"new"},{"label":"Б/у","value":"used"}]', 'subtree', NULL, '[]', 2);

-- Кондиционеры.
SELECT pg_temp.ensure_filter('electronics-climate-ac', 'ac_type', 'Тип кондиционера', 'select',
  '[{"label":"Сплит-система","value":"split"},{"label":"Мобильный","value":"mobile"},{"label":"Оконный","value":"window"},{"label":"Кассетный","value":"cassette"},{"label":"Канальный","value":"duct"}]',
  'category', NULL, '[]', 1);
SELECT pg_temp.ensure_filter('electronics-climate-ac', 'power_cooling_kw', 'Мощность охлаждения, кВт', 'range', '[]', 'category', NULL, '[]', 2);
SELECT pg_temp.ensure_filter('electronics-climate-ac', 'area_m2', 'Площадь, м²', 'range', '[]', 'category', NULL, '[]', 3);

-- Обогреватели.
SELECT pg_temp.ensure_filter('electronics-climate-heater', 'heater_type', 'Тип обогревателя', 'select',
  '[{"label":"Масляный","value":"oil"},{"label":"Конвектор","value":"convector"},{"label":"Инфракрасный","value":"infrared"},{"label":"Тепловентилятор","value":"fan"}]',
  'category', NULL, '[]', 1);
SELECT pg_temp.ensure_filter('electronics-climate-heater', 'power_kw', 'Мощность, кВт', 'range', '[]', 'category', NULL, '[]', 2);
SELECT pg_temp.ensure_filter('electronics-climate-heater', 'area_m2', 'Площадь, м²', 'range', '[]', 'category', NULL, '[]', 3);

-- Увлажнители.
SELECT pg_temp.ensure_filter('electronics-climate-humidifier', 'humidifier_type', 'Тип', 'select',
  '[{"label":"Ультразвуковой","value":"ultrasonic"},{"label":"Паровой","value":"steam"},{"label":"Климатический комплекс","value":"complex"}]',
  'category', NULL, '[]', 1);
SELECT pg_temp.ensure_filter('electronics-climate-humidifier', 'tank_l', 'Объём бака, л', 'range', '[]', 'category', NULL, '[]', 2);
SELECT pg_temp.ensure_filter('electronics-climate-humidifier', 'area_m2', 'Площадь, м²', 'range', '[]', 'category', NULL, '[]', 3);

-- Вентиляция.
SELECT pg_temp.ensure_filter('electronics-climate-vent', 'vent_type', 'Тип', 'select',
  '[{"label":"Приточная","value":"inflow"},{"label":"Вытяжная","value":"exhaust"},{"label":"Приточно-вытяжная","value":"combined"},{"label":"Вентилятор","value":"fan"},{"label":"Рекуператор","value":"recuperator"}]',
  'category', NULL, '[]', 1);

-- Очистители воздуха.
SELECT pg_temp.ensure_filter('electronics-climate-air', 'air_type', 'Тип', 'select',
  '[{"label":"Очиститель","value":"purifier"},{"label":"Мойка воздуха","value":"washer"},{"label":"Бризер","value":"breezer"}]',
  'category', NULL, '[]', 1);
SELECT pg_temp.ensure_filter('electronics-climate-air', 'area_m2', 'Площадь, м²', 'range', '[]', 'category', NULL, '[]', 2);

-- Генераторы.
SELECT pg_temp.ensure_filter('electronics-generators', 'generator_fuel', 'Топливо', 'select',
  '[{"label":"Бензин","value":"petrol"},{"label":"Дизель","value":"diesel"},{"label":"Газ","value":"gas"},{"label":"Инверторный","value":"inverter"}]',
  'subtree', NULL, '[]', 1);
SELECT pg_temp.ensure_filter('electronics-generators', 'power_kw', 'Мощность, кВт', 'range', '[]', 'subtree', NULL, '[]', 2);
SELECT pg_temp.ensure_filter('electronics-generators', 'voltage', 'Напряжение', 'select',
  '[{"label":"220 В","value":"220"},{"label":"380 В","value":"380"},{"label":"220/380 В","value":"both"}]',
  'subtree', NULL, '[]', 3);
SELECT pg_temp.ensure_filter('electronics-generators', 'start_type', 'Запуск', 'select',
  '[{"label":"Ручной","value":"manual"},{"label":"Электростартер","value":"electric"},{"label":"Автозапуск","value":"auto"}]',
  'subtree', NULL, '[]', 4);
SELECT pg_temp.ensure_filter('electronics-generators', 'phases', 'Фазность', 'select',
  '[{"label":"Однофазный","value":"single"},{"label":"Трёхфазный","value":"three"}]',
  'subtree', NULL, '[]', 5);
SELECT pg_temp.ensure_filter('electronics-generators', 'brand', 'Бренд', 'text', '[]', 'subtree', NULL, '[]', 6);
SELECT pg_temp.ensure_filter('electronics-generators', 'condition', 'Состояние', 'select',
  '[{"label":"Новое","value":"new"},{"label":"Б/у","value":"used"}]', 'subtree', NULL, '[]', 7);

-- =========================================================================
-- 2. Автозапчасти: типы
-- =========================================================================

SELECT pg_temp.ensure_category('auto-parts-audio', 'Автозвук и мультимедиа', 'auto-parts', 'Speaker', 8);
SELECT pg_temp.ensure_category('auto-parts-audio-speakers', 'Акустика', 'auto-parts-audio', 'Speaker', 1);
SELECT pg_temp.ensure_category('auto-parts-audio-subwoofers', 'Сабвуферы', 'auto-parts-audio', 'Speaker', 2);
SELECT pg_temp.ensure_category('auto-parts-audio-amplifiers', 'Усилители', 'auto-parts-audio', 'AudioLines', 3);
SELECT pg_temp.ensure_category('auto-parts-audio-headunits', 'Магнитолы', 'auto-parts-audio', 'Radio', 4);
SELECT pg_temp.ensure_category('auto-parts-audio-processors', 'Процессоры', 'auto-parts-audio', 'Cpu', 5);
SELECT pg_temp.ensure_category('auto-parts-audio-cameras', 'Камеры и парктроники', 'auto-parts-audio', 'Camera', 6);
SELECT pg_temp.ensure_category('auto-parts-audio-navigation', 'Навигация', 'auto-parts-audio', 'Map', 7);
SELECT pg_temp.ensure_category('auto-parts-audio-wiring', 'Провода и аксессуары', 'auto-parts-audio', 'Cable', 8);

SELECT pg_temp.ensure_category('auto-parts-suspension', 'Подвеска и рулевое', 'auto-parts', 'CircleDot', 9);
SELECT pg_temp.ensure_category('auto-parts-suspension-shocks', 'Амортизаторы', 'auto-parts-suspension', 'Activity', 1);
SELECT pg_temp.ensure_category('auto-parts-suspension-springs', 'Пружины', 'auto-parts-suspension', 'Waves', 2);
SELECT pg_temp.ensure_category('auto-parts-suspension-arms', 'Рычаги', 'auto-parts-suspension', 'GitBranch', 3);
SELECT pg_temp.ensure_category('auto-parts-suspension-balls', 'Шаровые опоры', 'auto-parts-suspension', 'Circle', 4);
SELECT pg_temp.ensure_category('auto-parts-suspension-stabilizers', 'Стойки стабилизатора', 'auto-parts-suspension', 'Minus', 5);
SELECT pg_temp.ensure_category('auto-parts-suspension-steering', 'Рулевое управление', 'auto-parts-suspension', 'SteeringWheel', 6);

SELECT pg_temp.ensure_category('auto-parts-brakes', 'Тормозная система', 'auto-parts', 'Disc', 10);
SELECT pg_temp.ensure_category('auto-parts-brakes-pads', 'Колодки', 'auto-parts-brakes', 'Square', 1);
SELECT pg_temp.ensure_category('auto-parts-brakes-discs', 'Диски и барабаны', 'auto-parts-brakes', 'Disc', 2);
SELECT pg_temp.ensure_category('auto-parts-brakes-calipers', 'Суппорты', 'auto-parts-brakes', 'Clamp', 3);
SELECT pg_temp.ensure_category('auto-parts-brakes-abs', 'ABS и датчики', 'auto-parts-brakes', 'Gauge', 4);
SELECT pg_temp.ensure_category('auto-parts-brakes-hoses', 'Шланги и жидкость', 'auto-parts-brakes', 'Droplets', 5);

SELECT pg_temp.ensure_category('auto-parts-transmission', 'Трансмиссия и сцепление', 'auto-parts', 'Cog', 11);
SELECT pg_temp.ensure_category('auto-parts-transmission-clutch', 'Сцепление', 'auto-parts-transmission', 'Circle', 1);
SELECT pg_temp.ensure_category('auto-parts-transmission-gearbox', 'Коробка передач', 'auto-parts-transmission', 'Settings', 2);
SELECT pg_temp.ensure_category('auto-parts-transmission-drives', 'Приводы', 'auto-parts-transmission', 'GitCommitHorizontal', 3);
SELECT pg_temp.ensure_category('auto-parts-transmission-cv', 'ШРУСы и пыльники', 'auto-parts-transmission', 'RotateCw', 4);
SELECT pg_temp.ensure_category('auto-parts-transmission-reducer', 'Редукторы', 'auto-parts-transmission', 'Cog', 5);

SELECT pg_temp.ensure_category('auto-parts-interior', 'Салон и интерьер', 'auto-parts', 'Armchair', 12);
SELECT pg_temp.ensure_category('auto-parts-interior-seats', 'Сиденья', 'auto-parts-interior', 'Armchair', 1);
SELECT pg_temp.ensure_category('auto-parts-interior-panel', 'Панель приборов', 'auto-parts-interior', 'Gauge', 2);
SELECT pg_temp.ensure_category('auto-parts-interior-wheel', 'Руль', 'auto-parts-interior', 'SteeringWheel', 3);
SELECT pg_temp.ensure_category('auto-parts-interior-trim', 'Обшивка', 'auto-parts-interior', 'Layers', 4);
SELECT pg_temp.ensure_category('auto-parts-interior-mats', 'Коврики', 'auto-parts-interior', 'Grid2X2', 5);
SELECT pg_temp.ensure_category('auto-parts-interior-covers', 'Чехлы', 'auto-parts-interior', 'Shirt', 6);

SELECT pg_temp.ensure_category('auto-parts-lighting', 'Оптика и освещение', 'auto-parts', 'Lightbulb', 13);
SELECT pg_temp.ensure_category('auto-parts-lighting-headlights', 'Фары', 'auto-parts-lighting', 'Lamp', 1);
SELECT pg_temp.ensure_category('auto-parts-lighting-taillights', 'Фонари', 'auto-parts-lighting', 'LampDesk', 2);
SELECT pg_temp.ensure_category('auto-parts-lighting-turn', 'Поворотники', 'auto-parts-lighting', 'Triangle', 3);
SELECT pg_temp.ensure_category('auto-parts-lighting-bulbs', 'Лампы', 'auto-parts-lighting', 'Lightbulb', 4);
SELECT pg_temp.ensure_category('auto-parts-lighting-xenon', 'Ксенон и LED', 'auto-parts-lighting', 'Sparkles', 5);

SELECT pg_temp.ensure_category('auto-parts-accessories', 'Аксессуары и тюнинг', 'auto-parts', 'Wrench', 14);
SELECT pg_temp.ensure_category('auto-parts-accessories-holders', 'Держатели', 'auto-parts-accessories', 'Smartphone', 1);
SELECT pg_temp.ensure_category('auto-parts-accessories-tuning', 'Тюнинг', 'auto-parts-accessories', 'Sparkles', 2);
SELECT pg_temp.ensure_category('auto-parts-accessories-covers', 'Чехлы и накидки', 'auto-parts-accessories', 'Shirt', 3);

SELECT pg_temp.ensure_category('auto-parts-to', 'Запчасти для ТО', 'auto-parts', 'Filter', 15);
SELECT pg_temp.ensure_category('auto-parts-to-filters', 'Фильтры', 'auto-parts-to', 'Filter', 1);
SELECT pg_temp.ensure_category('auto-parts-to-plugs', 'Свечи', 'auto-parts-to', 'Zap', 2);
SELECT pg_temp.ensure_category('auto-parts-to-belts', 'Ремни и ролики', 'auto-parts-to', 'Circle', 3);
SELECT pg_temp.ensure_category('auto-parts-to-wipers', 'Щётки стеклоочистителя', 'auto-parts-to', 'Waves', 4);

-- Запчасти по маркам (для навигации; фильтры наследуются из auto-parts).
SELECT pg_temp.ensure_category('auto-parts-brands', 'Запчасти по маркам', 'auto-parts', 'Car', 20);
SELECT pg_temp.ensure_category('auto-parts-brand-toyota', 'Toyota', 'auto-parts-brands', 'Car', 1);
SELECT pg_temp.ensure_category('auto-parts-brand-volkswagen', 'Volkswagen', 'auto-parts-brands', 'Car', 2);
SELECT pg_temp.ensure_category('auto-parts-brand-kia', 'Kia', 'auto-parts-brands', 'Car', 3);
SELECT pg_temp.ensure_category('auto-parts-brand-hyundai', 'Hyundai', 'auto-parts-brands', 'Car', 4);
SELECT pg_temp.ensure_category('auto-parts-brand-lada', 'LADA (ВАЗ)', 'auto-parts-brands', 'Car', 5);
SELECT pg_temp.ensure_category('auto-parts-brand-bmw', 'BMW', 'auto-parts-brands', 'Car', 6);
SELECT pg_temp.ensure_category('auto-parts-brand-mercedes', 'Mercedes-Benz', 'auto-parts-brands', 'Car', 7);
SELECT pg_temp.ensure_category('auto-parts-brand-ford', 'Ford', 'auto-parts-brands', 'Car', 8);
SELECT pg_temp.ensure_category('auto-parts-brand-nissan', 'Nissan', 'auto-parts-brands', 'Car', 9);
SELECT pg_temp.ensure_category('auto-parts-brand-chery', 'Chery', 'auto-parts-brands', 'Car', 10);
SELECT pg_temp.ensure_category('auto-parts-brand-haval', 'Haval', 'auto-parts-brands', 'Car', 11);
SELECT pg_temp.ensure_category('auto-parts-brand-geely', 'Geely', 'auto-parts-brands', 'Car', 12);

-- =========================================================================
-- 3. Справочники брендов
-- =========================================================================

-- Марки автомобилей (дополняем существующий справочник).
INSERT INTO catalog_dict_items (dict_id, name, slug, code, sort_order)
SELECT d.id, v.name, v.slug, v.slug, v.sort
FROM catalog_dicts d
CROSS JOIN (VALUES
  ('Chery','chery',100), ('Geely','geely',101), ('Haval','haval',102),
  ('Great Wall','great-wall',103), ('Changan','changan',104), ('EXEED','exeed',105),
  ('Omoda','omoda',106), ('Jetour','jetour',107), ('Tank','tank',108),
  ('BYD','byd',109), ('Tesla','tesla',110), ('Peugeot','peugeot',111),
  ('Citroen','citroen',112), ('Opel','opel',113), ('Chevrolet','chevrolet',114),
  ('Daewoo','daewoo',115), ('Fiat','fiat',116), ('Land Rover','land-rover',117),
  ('Jaguar','jaguar',118), ('Infiniti','infiniti',119), ('Jeep','jeep',120),
  ('Dodge','dodge',121), ('Cadillac','cadillac',122), ('SEAT','seat',123),
  ('Dacia','dacia',124), ('UAZ','uaz',125), ('GAZ','gaz',126),
  ('Moskvich','moskvich',127), ('SsangYong','ssangyong',128), ('MINI','mini',129)
) AS v(name, slug, sort)
WHERE d.key = 'car_brand'
ON CONFLICT (dict_id, slug) DO UPDATE SET name = EXCLUDED.name, code = EXCLUDED.code;

-- Модели (parent_id = марка из car_brand).
INSERT INTO catalog_dict_items (dict_id, parent_id, name, slug, code, sort_order)
SELECT m.id, b.id, v.name, v.slug, v.slug, v.sort
FROM catalog_dicts m
JOIN (VALUES
  ('toyota','Highlander','highlander',200), ('toyota','Prius','prius',201), ('toyota','Yaris','yaris',202),
  ('kia','Rio','rio',210), ('kia','Sportage','sportage',211), ('kia','Ceed','ceed',212), ('kia','Sorento','sorento',213),
  ('hyundai','Solaris','solaris',220), ('hyundai','Creta','creta',221), ('hyundai','Tucson','tucson',222), ('hyundai','Santa Fe','santa-fe',223),
  ('lada','XRAY','xray',230),
  ('volkswagen','Polo','polo',240), ('volkswagen','Golf','golf',241), ('volkswagen','Tiguan','tiguan',242), ('volkswagen','Passat','passat',243),
  ('bmw','7 Series','7-series',250),
  ('mercedes','C-Class','c-class',260), ('mercedes','E-Class','e-class',261), ('mercedes','GLC','glc',262),
  ('chery','Tiggo 4','tiggo-4',270), ('chery','Tiggo 7 Pro','tiggo-7-pro',271), ('chery','Tiggo 8 Pro','tiggo-8-pro',272),
  ('haval','Jolion','jolion',280), ('haval','F7','f7',281), ('haval','Dargo','dargo',282),
  ('geely','Coolray','coolray',290), ('geely','Atlas','atlas',291), ('geely','Tugella','tugella',292),
  ('ford','Focus','focus',300), ('ford','Kuga','kuga',301),
  ('nissan','Qashqai','qashqai',310), ('nissan','X-Trail','x-trail',311),
  ('renault','Logan','logan',320), ('renault','Duster','duster',321), ('renault','Sandero','sandero',322),
  ('skoda','Octavia','octavia',330), ('skoda','Rapid','rapid',331), ('skoda','Kodiaq','kodiaq',332),
  ('mazda','3','mazda-3',340), ('mazda','6','mazda-6',341), ('mazda','CX-5','cx-5',342)
) AS v(brand_slug, name, slug, sort) ON true
JOIN catalog_dict_items b
  ON b.dict_id = (SELECT id FROM catalog_dicts WHERE key = 'car_brand')
 AND b.slug = v.brand_slug
WHERE m.key = 'car_model'
ON CONFLICT (dict_id, slug) DO UPDATE SET parent_id = EXCLUDED.parent_id, name = EXCLUDED.name;

-- Бренды автозапчастей.
INSERT INTO catalog_dicts (key, name, entity_kind, is_global, sort_order)
VALUES ('car_part_brand', 'Бренд автозапчасти', 'custom', true, 0)
ON CONFLICT DO NOTHING;

INSERT INTO catalog_dict_items (dict_id, name, slug, code, sort_order)
SELECT d.id, v.name, v.slug, v.slug, v.sort
FROM catalog_dicts d
CROSS JOIN (VALUES
  ('Bosch','bosch',1), ('Brembo','brembo',2), ('SACHS','sachs',3), ('KYB','kyb',4),
  ('Mann-Filter','mann',5), ('Febi','febi',6), ('Gates','gates',7), ('NGK','ngk',8),
  ('Denso','denso',9), ('Valeo','valeo',10), ('Magneti Marelli','magneti-marelli',11),
  ('Delphi','delphi',12), ('TRW','trw',13), ('MOBIS','mobis',14), ('Osram','osram',15),
  ('Philips','philips',16), ('Castrol','castrol',17), ('Mobil','mobil',18),
  ('Shell','shell',19), ('Michelin','michelin',20), ('Bridgestone','bridgestone',21),
  ('Nokian','nokian',22)
) AS v(name, slug, sort)
WHERE d.key = 'car_part_brand'
ON CONFLICT (dict_id, slug) DO UPDATE SET name = EXCLUDED.name;

-- =========================================================================
-- 4. Фильтры автозапчастей (наследуются всем поддеревом)
-- =========================================================================

SELECT pg_temp.ensure_filter('auto-parts', 'for_vehicle', 'Для автомобиля', 'select',
  '[{"label":"Легковые","value":"cars"},{"label":"Грузовые","value":"trucks"},{"label":"Мотоциклы","value":"moto"}]',
  'subtree', NULL, '[]', 1);
SELECT pg_temp.ensure_filter('auto-parts', 'part_brand', 'Бренд детали', 'dictionary',
  '[]', 'subtree', 'car_part_brand', '[]', 2);
SELECT pg_temp.ensure_filter('auto-parts', 'part_condition', 'Состояние', 'select',
  '[{"label":"Новое","value":"new"},{"label":"Б/у","value":"used"}]', 'subtree', NULL, '[]', 3);
SELECT pg_temp.ensure_filter('auto-parts', 'car_brand', 'Марка авто', 'dictionary',
  '[]', 'subtree', 'car_brand', '[]', 4);
SELECT pg_temp.ensure_filter('auto-parts', 'car_model', 'Модель авто', 'dictionary',
  '[]', 'subtree', 'car_model', '[{"key":"car_brand"}]', 5);
SELECT pg_temp.ensure_filter('auto-parts', 'year', 'Год авто', 'range', '[]', 'subtree', NULL, '[]', 6);
SELECT pg_temp.ensure_filter('auto-parts', 'part_type', 'Тип запчасти', 'select',
  '[{"label":"Двигатель и агрегаты","value":"engine"},{"label":"Автозвук и мультимедиа","value":"audio"},{"label":"Электрика и электроника","value":"electric"},{"label":"Подвеска и рулевое","value":"suspension"},{"label":"Тормозная система","value":"brakes"},{"label":"Трансмиссия и сцепление","value":"transmission"},{"label":"Кузовные детали","value":"body"},{"label":"Салон и интерьер","value":"interior"},{"label":"Оптика и освещение","value":"lighting"},{"label":"Аксессуары и тюнинг","value":"accessories"},{"label":"Запчасти для ТО","value":"to"},{"label":"Шины и диски","value":"wheels"},{"label":"Масла и жидкости","value":"fluids"},{"label":"Автохимия","value":"chemistry"}]',
  'subtree', NULL, '[]', 7);
SELECT pg_temp.ensure_filter('auto-parts', 'originality', 'Оригинал / аналог', 'select',
  '[{"label":"Оригинал","value":"original"},{"label":"Аналог","value":"analog"},{"label":"Не знаю","value":"unknown"}]',
  'subtree', NULL, '[]', 8);
SELECT pg_temp.ensure_filter('auto-parts', 'article', 'Артикул', 'text', '[]', 'subtree', NULL, '[]', 9);

-- Тип детали внутри каждого раздела.
SELECT pg_temp.ensure_filter('auto-parts-engine', 'engine_part', 'Тип детали двигателя', 'select',
  '[{"label":"Двигатель в сборе","value":"assembly"},{"label":"ГБЦ","value":"head"},{"label":"Поршни и кольца","value":"pistons"},{"label":"Коленвал","value":"crankshaft"},{"label":"Распредвал","value":"camshaft"},{"label":"Турбина","value":"turbo"},{"label":"Радиатор и охлаждение","value":"cooling"},{"label":"Ремни и ролики","value":"timing"},{"label":"Прокладки и сальники","value":"gaskets"},{"label":"Опоры двигателя","value":"mounts"},{"label":"Топливная система","value":"fuel"},{"label":"Насос","value":"pump"}]',
  'subtree', NULL, '[]', 1);
SELECT pg_temp.ensure_filter('auto-parts-engine', 'engine_volume', 'Объём двигателя, л', 'range', '[]', 'subtree', NULL, '[]', 2);
SELECT pg_temp.ensure_filter('auto-parts-engine', 'engine_power', 'Мощность, л.с.', 'range', '[]', 'subtree', NULL, '[]', 3);
SELECT pg_temp.ensure_filter('auto-parts-engine', 'engine_fuel', 'Топливо', 'select',
  '[{"label":"Бензин","value":"petrol"},{"label":"Дизель","value":"diesel"},{"label":"Газ","value":"gas"},{"label":"Гибрид","value":"hybrid"},{"label":"Электро","value":"electric"}]',
  'subtree', NULL, '[]', 4);

SELECT pg_temp.ensure_filter('auto-parts-audio', 'audio_type', 'Тип', 'select',
  '[{"label":"Магнитола","value":"headunit"},{"label":"Акустика","value":"speaker"},{"label":"Сабвуфер","value":"subwoofer"},{"label":"Усилитель","value":"amplifier"},{"label":"Процессор","value":"processor"},{"label":"Камера","value":"camera"},{"label":"Навигация","value":"navigation"},{"label":"Провода","value":"wiring"}]',
  'subtree', NULL, '[]', 1);
SELECT pg_temp.ensure_filter('auto-parts-audio', 'audio_size', 'Размер/диаметр', 'text', '[]', 'subtree', NULL, '[]', 2);

SELECT pg_temp.ensure_filter('auto-parts-electrics', 'electric_part', 'Тип детали', 'select',
  '[{"label":"Аккумулятор","value":"battery"},{"label":"Стартер","value":"starter"},{"label":"Генератор","value":"generator"},{"label":"Датчик","value":"sensor"},{"label":"Проводка","value":"wiring"},{"label":"Блок управления","value":"ecu"},{"label":"Реле","value":"relay"},{"label":"Предохранители","value":"fuse"},{"label":"Лампа","value":"lamp"}]',
  'subtree', NULL, '[]', 1);
SELECT pg_temp.ensure_filter('auto-parts-electrics', 'battery_capacity', 'Ёмкость АКБ, Ач', 'range', '[]', 'subtree', NULL, '[]', 2);
SELECT pg_temp.ensure_filter('auto-parts-electrics', 'voltage', 'Напряжение', 'select',
  '[{"label":"12 В","value":"12"},{"label":"24 В","value":"24"}]', 'subtree', NULL, '[]', 3);

SELECT pg_temp.ensure_filter('auto-parts-suspension', 'suspension_part', 'Тип детали', 'select',
  '[{"label":"Амортизатор","value":"shock"},{"label":"Пружина","value":"spring"},{"label":"Рычаг","value":"arm"},{"label":"Шаровая опора","value":"ball"},{"label":"Стойка стабилизатора","value":"stabilizer"},{"label":"Рулевая рейка","value":"rack"},{"label":"Насос ГУР","value":"pump"}]',
  'subtree', NULL, '[]', 1);

SELECT pg_temp.ensure_filter('auto-parts-brakes', 'brake_part', 'Тип детали', 'select',
  '[{"label":"Колодки","value":"pads"},{"label":"Диски","value":"discs"},{"label":"Суппорт","value":"caliper"},{"label":"Барабаны","value":"drums"},{"label":"Датчик ABS","value":"abs"},{"label":"Шланг","value":"hose"}]',
  'subtree', NULL, '[]', 1);

SELECT pg_temp.ensure_filter('auto-parts-transmission', 'transmission_part', 'Тип детали', 'select',
  '[{"label":"Сцепление","value":"clutch"},{"label":"Коробка передач","value":"gearbox"},{"label":"Привод","value":"drive"},{"label":"ШРУС","value":"cv"},{"label":"Редуктор","value":"reducer"}]',
  'subtree', NULL, '[]', 1);
SELECT pg_temp.ensure_filter('auto-parts-transmission', 'transmission_type', 'Тип КПП', 'select',
  '[{"label":"Механика","value":"manual"},{"label":"Автомат","value":"auto"},{"label":"Робот","value":"robot"},{"label":"Вариатор","value":"variator"}]',
  'subtree', NULL, '[]', 2);

SELECT pg_temp.ensure_filter('auto-parts-body', 'body_part', 'Тип детали', 'select',
  '[{"label":"Бампер","value":"bumper"},{"label":"Дверь","value":"door"},{"label":"Капот","value":"hood"},{"label":"Крыло","value":"fender"},{"label":"Зеркало","value":"mirror"},{"label":"Решётка","value":"grille"},{"label":"Порог","value":"sill"}]',
  'subtree', NULL, '[]', 1);

SELECT pg_temp.ensure_filter('auto-parts-interior', 'interior_part', 'Тип', 'select',
  '[{"label":"Сиденье","value":"seat"},{"label":"Панель","value":"panel"},{"label":"Руль","value":"wheel"},{"label":"Обшивка","value":"trim"},{"label":"Коврики","value":"mats"},{"label":"Чехлы","value":"covers"}]',
  'subtree', NULL, '[]', 1);

SELECT pg_temp.ensure_filter('auto-parts-lighting', 'lighting_part', 'Тип', 'select',
  '[{"label":"Фара","value":"headlight"},{"label":"Фонарь","value":"taillight"},{"label":"Поворотник","value":"turn"},{"label":"Лампа","value":"bulb"},{"label":"Ксенон/LED","value":"xenon"}]',
  'subtree', NULL, '[]', 1);

SELECT pg_temp.ensure_filter('auto-parts-to', 'to_part', 'Тип', 'select',
  '[{"label":"Масляный фильтр","value":"oil-filter"},{"label":"Воздушный фильтр","value":"air-filter"},{"label":"Салонный фильтр","value":"cabin-filter"},{"label":"Топливный фильтр","value":"fuel-filter"},{"label":"Свечи","value":"spark-plug"},{"label":"Ремень ГРМ","value":"timing-belt"},{"label":"Щётки","value":"wipers"}]',
  'subtree', NULL, '[]', 1);

SELECT pg_temp.ensure_filter('auto-parts-accessories', 'accessory_type', 'Тип', 'select',
  '[{"label":"Держатель","value":"holder"},{"label":"Тюнинг","value":"tuning"},{"label":"Чехол","value":"cover"}]',
  'subtree', NULL, '[]', 1);

-- =========================================================================
-- 5. Базовые фильтры для телефонов, ноутбуков и ТВ (гибкость поиска)
-- =========================================================================

SELECT pg_temp.ensure_filter('phones', 'phone_brand', 'Бренд', 'dictionary', '[]', 'category', 'phone_brand', '[]', 1);
SELECT pg_temp.ensure_filter('phones', 'phone_model', 'Модель', 'dictionary', '[]', 'category', 'phone_model', '[{"key":"phone_brand"}]', 2);
SELECT pg_temp.ensure_filter('phones', 'phone_memory', 'Память', 'dictionary', '[]', 'category', 'phone_memory', '[]', 3);
SELECT pg_temp.ensure_filter('phones', 'condition', 'Состояние', 'select',
  '[{"label":"Новое","value":"new"},{"label":"Б/у","value":"used"}]', 'category', NULL, '[]', 4);

SELECT pg_temp.ensure_filter('computers-laptops', 'laptop_brand', 'Бренд', 'dictionary', '[]', 'category', 'laptop_brand', '[]', 1);
SELECT pg_temp.ensure_filter('computers-laptops', 'laptop_model', 'Модель', 'dictionary', '[]', 'category', 'laptop_model', '[{"key":"laptop_brand"}]', 2);
SELECT pg_temp.ensure_filter('computers-laptops', 'cpu', 'Процессор', 'dictionary', '[]', 'category', 'cpu', '[]', 3);
SELECT pg_temp.ensure_filter('computers-laptops', 'ram', 'Оперативная память', 'dictionary', '[]', 'category', 'ram', '[]', 4);
SELECT pg_temp.ensure_filter('computers-laptops', 'storage', 'Накопитель', 'dictionary', '[]', 'category', 'storage', '[]', 5);
SELECT pg_temp.ensure_filter('computers-laptops', 'condition', 'Состояние', 'select',
  '[{"label":"Новое","value":"new"},{"label":"Б/у","value":"used"}]', 'category', NULL, '[]', 6);

SELECT pg_temp.ensure_filter('electronics-av', 'tv_brand', 'Бренд ТВ', 'dictionary', '[]', 'category', 'tv_brand', '[]', 1);
SELECT pg_temp.ensure_filter('electronics-av', 'tv_model', 'Модель ТВ', 'dictionary', '[]', 'category', 'tv_model', '[{"key":"tv_brand"}]', 2);
SELECT pg_temp.ensure_filter('electronics-av', 'tv_diagonal', 'Диагональ', 'dictionary', '[]', 'category', 'tv_diagonal', '[]', 3);
SELECT pg_temp.ensure_filter('electronics-av', 'tv_resolution', 'Разрешение', 'dictionary', '[]', 'category', 'tv_resolution', '[]', 4);
SELECT pg_temp.ensure_filter('electronics-av', 'tv_screen_type', 'Тип экрана', 'dictionary', '[]', 'category', 'tv_screen_type', '[]', 5);

-- Сбрасываем кэш классификации после применения (в рамках сессии миграции не нужен,
-- сервер перезапускается при деплое).
