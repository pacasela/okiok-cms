-- =========================================================
-- 074_classification_seed.sql
--
-- Начальные (реальные) справочники и уровни классификации.
-- Все строки идемпотентны: повторный прогон не дублирует данные.
-- Старые объявления НЕ получают марку/модель «по тексту»: ниже есть только
-- безопасное сопоставление точного однозначного совпадения имени.
-- =========================================================

-- ---------------------------------------------------------
-- 1. Легаси-марки как листья категорий скрываем из навигации.
--    Категории остаются активными: объявления в них не пропадают из поиска.
-- ---------------------------------------------------------
UPDATE categories c
SET is_archived = true
FROM categories p
WHERE c.parent_id = p.id
  AND p.slug IN ('auto-cars', 'auto-moto', 'phones-smartphones', 'phones-tablets')
  AND c.slug <> p.slug;

-- ---------------------------------------------------------
-- 2. Справочники
-- ---------------------------------------------------------
INSERT INTO catalog_dicts (key, name, entity_kind, is_global, sort_order)
SELECT v.key, v.name, v.kind, true, v.sort_order
FROM (VALUES
  ('car_brand','Марка автомобиля','brand',10),
  ('car_model','Модель автомобиля','model',20),
  ('car_generation','Поколение автомобиля','generation',30),
  ('car_modification','Модификация автомобиля','modification',40),
  ('car_body_type','Тип кузова','body_type',50),
  ('car_fuel','Тип топлива','fuel',60),
  ('car_transmission','Коробка передач','transmission',70),
  ('car_drive','Привод','drive',80),
  ('color','Цвет','color',90),
  ('phone_brand','Производитель смартфона','brand',110),
  ('phone_model','Модель смартфона','model',120),
  ('phone_memory','Объём памяти','memory',130),
  ('laptop_brand','Производитель ноутбука','brand',140),
  ('laptop_model','Модель ноутбука','model',150),
  ('cpu','Процессор','cpu',160),
  ('ram','Оперативная память','ram',170),
  ('storage','Накопитель','storage',180),
  ('gpu','Видеокарта','gpu',190),
  ('tv_brand','Производитель телевизора','brand',200),
  ('tv_model','Модель телевизора','model',210),
  ('tv_diagonal','Диагональ экрана','diagonal',220),
  ('tv_resolution','Разрешение','resolution',230),
  ('tv_screen_type','Тип экрана','screen_type',240),
  ('realty_deal_type','Тип сделки','deal_type',250),
  ('realty_object_type','Тип объекта','object_type',260),
  ('room_count','Количество комнат','room_count',270),
  ('clothing_type','Тип одежды','product_type',280),
  ('clothing_brand','Бренд одежды','brand',290),
  ('clothing_size','Размер','size',300),
  ('material','Материал','material',310),
  ('job_sphere','Сфера деятельности','industry',320),
  ('job_profession','Профессия','profession',330),
  ('job_specialization','Специализация','specialization',340),
  ('employment_type','Тип занятости','employment',350),
  ('service_category','Категория услуги','service_category',360),
  ('service_kind','Вид услуги','service_kind',370),
  ('service_specialization','Специализация услуги','specialization',380)
) AS v(key, name, kind, sort_order)
ON CONFLICT (key) WHERE category_id IS NULL DO NOTHING;

-- ---------------------------------------------------------
-- 3. Элементы справочников. code — стабильный идентификатор,
--    name — отображаемое значение, slug используется только для URL.
-- ---------------------------------------------------------
INSERT INTO catalog_dict_items (dict_id, name, slug, code, aliases, sort_order)
SELECT d.id, v.name, v.code, v.code,
       CASE WHEN v.aliases IS NULL THEN '[]'::jsonb ELSE to_jsonb(v.aliases) END,
       v.sort_order
FROM (VALUES
  ('car_brand','LADA','lada',ARRAY['ВАЗ','Ваз','Lada'],1),
  ('car_brand','Toyota','toyota',ARRAY['Тойота'],2),
  ('car_brand','BMW','bmw',ARRAY['БМВ'],3),
  ('car_brand','Hyundai','hyundai',ARRAY['Хёндай'],4),
  ('car_brand','Kia','kia',ARRAY['Киа'],5),
  ('car_brand','Volkswagen','volkswagen',ARRAY['Фольксваген'],6),
  ('car_brand','Mercedes-Benz','mercedes',ARRAY['Мерседес','Mercedes'],7),
  ('car_brand','Audi','audi',ARRAY['Ауди'],8),
  ('car_brand','Nissan','nissan',ARRAY['Ниссан'],9),
  ('car_brand','Renault','renault',ARRAY['Рено'],10),
  ('car_brand','Ford','ford',ARRAY['Форд'],11),
  ('car_brand','Skoda','skoda',ARRAY['Шкода'],12),
  ('car_brand','Mazda','mazda',ARRAY['Мазда'],13),
  ('car_brand','Honda','honda',ARRAY['Хонда'],14),
  ('car_brand','Mitsubishi','mitsubishi',ARRAY['Мицубиси'],15),
  ('car_brand','Subaru','subaru',ARRAY['Субару'],16),
  ('car_brand','Suzuki','suzuki',ARRAY['Судзуки'],17),
  ('car_brand','Volvo','volvo',ARRAY['Вольво'],18),
  ('car_brand','Lexus','lexus',ARRAY['Лексус'],19),

  ('car_model','Granta','granta',ARRAY['Гранта'],1),
  ('car_model','Vesta','vesta',ARRAY['Веста'],2),
  ('car_model','Niva','niva',ARRAY['Нива'],3),
  ('car_model','Largus','largus',ARRAY['Ларгус'],4),
  ('car_model','Priora','priora',ARRAY['Приора'],5),
  ('car_model','Kalina','kalina',ARRAY['Калина'],6),
  ('car_model','Camry','camry',ARRAY['Камри'],7),
  ('car_model','Corolla','corolla',ARRAY['Королла'],8),
  ('car_model','RAV4','rav4',ARRAY['RAV 4'],9),
  ('car_model','Land Cruiser','land-cruiser',ARRAY['Land Cruiser 200'],10),
  ('car_model','3 Series','3-series',ARRAY['3 серии','E90','F30'],11),
  ('car_model','5 Series','5-series',ARRAY['5 серии'],12),
  ('car_model','X3','x3','{}'::text[],13),
  ('car_model','X5','x5','{}'::text[],14),

  ('car_body_type','Седан','sedan','{}'::text[],1),
  ('car_body_type','Хэтчбек','hatchback','{}'::text[],2),
  ('car_body_type','Универсал','wagon','{}'::text[],3),
  ('car_body_type','SUV','suv',ARRAY['Внедорожник'],4),
  ('car_body_type','Купе','coupe','{}'::text[],5),
  ('car_body_type','Лифтбек','liftback','{}'::text[],6),
  ('car_body_type','Минивэн','minivan','{}'::text[],7),
  ('car_body_type','Пикап','pickup','{}'::text[],8),
  ('car_fuel','Бензин','petrol','{}'::text[],1),
  ('car_fuel','Дизель','diesel','{}'::text[],2),
  ('car_fuel','Гибрид','hybrid','{}'::text[],3),
  ('car_fuel','Электро','electric','{}'::text[],4),
  ('car_fuel','Газ','gas','{}'::text[],5),
  ('car_transmission','Автомат','automatic','{}'::text[],1),
  ('car_transmission','Механика','manual','{}'::text[],2),
  ('car_transmission','Робот','robot','{}'::text[],3),
  ('car_transmission','Вариатор','cvt','{}'::text[],4),
  ('car_drive','Передний','fwd','{}'::text[],1),
  ('car_drive','Задний','rwd','{}'::text[],2),
  ('car_drive','Полный','awd',ARRAY['4WD'],3),
  ('color','Белый','white','{}'::text[],1),
  ('color','Чёрный','black','{}'::text[],2),
  ('color','Серебристый','silver','{}'::text[],3),
  ('color','Серый','gray','{}'::text[],4),
  ('color','Красный','red','{}'::text[],5),
  ('color','Синий','blue','{}'::text[],6),
  ('color','Зелёный','green','{}'::text[],7),
  ('color','Бежевый','beige','{}'::text[],8),

  ('phone_brand','Apple','apple',ARRAY['iPhone'],1),
  ('phone_brand','Samsung','samsung',ARRAY['Самсунг'],2),
  ('phone_brand','Xiaomi','xiaomi',ARRAY['Ксяоми','Redmi','POCO'],3),
  ('phone_brand','Huawei','huawei',ARRAY['Хуавей','Honor'],4),
  ('phone_brand','Honor','honor','{}'::text[],5),
  ('phone_brand','Realme','realme','{}'::text[],6),
  ('phone_brand','Google','google',ARRAY['Pixel'],7),
  ('phone_model','iPhone 15','iphone-15','{}'::text[],1),
  ('phone_model','iPhone 14','iphone-14','{}'::text[],2),
  ('phone_model','Galaxy S24','galaxy-s24','{}'::text[],3),
  ('phone_model','Galaxy A54','galaxy-a54','{}'::text[],4),
  ('phone_model','Redmi Note 13','redmi-note-13','{}'::text[],5),
  ('phone_model','Xiaomi 14','xiaomi-14','{}'::text[],6),
  ('phone_memory','64 ГБ','64gb','{}'::text[],1),
  ('phone_memory','128 ГБ','128gb','{}'::text[],2),
  ('phone_memory','256 ГБ','256gb','{}'::text[],3),
  ('phone_memory','512 ГБ','512gb','{}'::text[],4),

  ('laptop_brand','Apple','apple',ARRAY['MacBook'],1),
  ('laptop_brand','ASUS','asus','{}'::text[],2),
  ('laptop_brand','Lenovo','lenovo','{}'::text[],3),
  ('laptop_brand','HP','hp','{}'::text[],4),
  ('laptop_brand','Dell','dell','{}'::text[],5),
  ('laptop_brand','Acer','acer','{}'::text[],6),
  ('laptop_brand','Huawei','huawei','{}'::text[],7),
  ('laptop_model','MacBook Air 13','macbook-air-13','{}'::text[],1),
  ('laptop_model','MacBook Pro 14','macbook-pro-14','{}'::text[],2),
  ('laptop_model','ThinkPad X1','thinkpad-x1','{}'::text[],3),
  ('cpu','Intel Core i5','core-i5','{}'::text[],1),
  ('cpu','Intel Core i7','core-i7','{}'::text[],2),
  ('cpu','AMD Ryzen 5','ryzen-5','{}'::text[],3),
  ('cpu','AMD Ryzen 7','ryzen-7','{}'::text[],4),
  ('cpu','Apple M3','m3','{}'::text[],5),
  ('ram','8 ГБ','8gb','{}'::text[],1),
  ('ram','16 ГБ','16gb','{}'::text[],2),
  ('ram','32 ГБ','32gb','{}'::text[],3),
  ('storage','256 ГБ SSD','256ssd','{}'::text[],1),
  ('storage','512 ГБ SSD','512ssd','{}'::text[],2),
  ('storage','1 ТБ SSD','1tssd','{}'::text[],3),
  ('gpu','Интегрированная','integrated','{}'::text[],1),
  ('gpu','NVIDIA GeForce RTX 4060','rtx-4060','{}'::text[],2),
  ('gpu','NVIDIA GeForce RTX 4070','rtx-4070','{}'::text[],3),

  ('tv_brand','Samsung','samsung','{}'::text[],1),
  ('tv_brand','LG','lg','{}'::text[],2),
  ('tv_brand','Sony','sony','{}'::text[],3),
  ('tv_brand','Xiaomi','xiaomi','{}'::text[],4),
  ('tv_brand','TCL','tcl','{}'::text[],5),
  ('tv_model','QLED 55','qled-55','{}'::text[],1),
  ('tv_model','OLED 65','oled-65','{}'::text[],2),
  ('tv_diagonal','32"','32','{}'::text[],1),
  ('tv_diagonal','43"','43','{}'::text[],2),
  ('tv_diagonal','55"','55','{}'::text[],3),
  ('tv_diagonal','65"','65','{}'::text[],4),
  ('tv_resolution','Full HD','fullhd','{}'::text[],1),
  ('tv_resolution','4K UHD','4k','{}'::text[],2),
  ('tv_resolution','8K','8k','{}'::text[],3),
  ('tv_screen_type','LED','led','{}'::text[],1),
  ('tv_screen_type','QLED','qled','{}'::text[],2),
  ('tv_screen_type','OLED','oled','{}'::text[],3),

  ('realty_deal_type','Продажа','sale','{}'::text[],1),
  ('realty_deal_type','Аренда','rent','{}'::text[],2),
  ('realty_deal_type','Посуточно','daily','{}'::text[],3),
  ('realty_object_type','Квартира','flat','{}'::text[],1),
  ('realty_object_type','Дом','house','{}'::text[],2),
  ('realty_object_type','Комната','room','{}'::text[],3),
  ('realty_object_type','Офис','office','{}'::text[],4),
  ('realty_object_type','Склад','warehouse','{}'::text[],5),
  ('realty_object_type','Земельный участок','land','{}'::text[],6),
  ('room_count','1','1',ARRAY['Однокомнатная'],1),
  ('room_count','2','2',ARRAY['Двухкомнатная'],2),
  ('room_count','3','3',ARRAY['Трёхкомнатная'],3),
  ('room_count','4','4','{}'::text[],4),
  ('room_count','5+','5','{}'::text[],5),

  ('clothing_type','Верхняя одежда','outerwear','{}'::text[],1),
  ('clothing_type','Платья','dresses','{}'::text[],2),
  ('clothing_type','Джинсы','jeans','{}'::text[],3),
  ('clothing_type','Футболки','tshirts','{}'::text[],4),
  ('clothing_type','Обувь','shoes','{}'::text[],5),
  ('clothing_brand','Nike','nike','{}'::text[],1),
  ('clothing_brand','Adidas','adidas','{}'::text[],2),
  ('clothing_brand','Zara','zara','{}'::text[],3),
  ('clothing_brand','H&M','hm','{}'::text[],4),
  ('clothing_size','XS','xs','{}'::text[],1),
  ('clothing_size','S','s','{}'::text[],2),
  ('clothing_size','M','m','{}'::text[],3),
  ('clothing_size','L','l','{}'::text[],4),
  ('clothing_size','XL','xl','{}'::text[],5),
  ('material','Хлопок','cotton','{}'::text[],1),
  ('material','Шерсть','wool','{}'::text[],2),
  ('material','Кожа','leather','{}'::text[],3),
  ('material','Полиэстер','polyester','{}'::text[],4),

  ('job_sphere','IT','it','{}'::text[],1),
  ('job_sphere','Строительство','construction','{}'::text[],2),
  ('job_sphere','Торговля','retail','{}'::text[],3),
  ('job_profession','Разработчик','developer','{}'::text[],4),
  ('job_profession','Водитель','driver','{}'::text[],5),
  ('job_profession','Продавец','seller','{}'::text[],6),
  ('job_specialization','Frontend','frontend','{}'::text[],1),
  ('job_specialization','Backend','backend','{}'::text[],2),
  ('employment_type','Полная занятость','full','{}'::text[],1),
  ('employment_type','Частичная занятость','part','{}'::text[],2),
  ('employment_type','Проектная работа','project','{}'::text[],3),
  ('employment_type','Стажировка','internship','{}'::text[],4),

  ('service_category','Ремонт и строительство','repair','{}'::text[],1),
  ('service_category','Красота и здоровье','beauty','{}'::text[],2),
  ('service_category','Обучение','education','{}'::text[],3),
  ('service_kind','Ремонт квартир','flat-repair','{}'::text[],1),
  ('service_kind','Электрика','electric','{}'::text[],2),
  ('service_kind','Парикмахерская','haircut','{}'::text[],3),
  ('service_specialization','Дизайн интерьера','interior','{}'::text[],1),
  ('service_specialization','Репетитор по математике','math-tutor','{}'::text[],2)
) AS v(dict_key, name, code, aliases, sort_order)
JOIN catalog_dicts d ON d.key = v.dict_key AND d.category_id IS NULL
ON CONFLICT (dict_id, slug) DO NOTHING;

-- Связи «модель → марка», «поколение → модель», «модификация → поколение».
-- Имена марок уникальны в справочнике — сопоставление по точному имени.
WITH model_links(brand_key, model_code, brand_code) AS (
  SELECT v.brand_key, v.model_code, v.brand_code
  FROM (VALUES
    ('car_brand','granta','lada'), ('car_brand','vesta','lada'),
    ('car_brand','niva','lada'), ('car_brand','largus','lada'),
    ('car_brand','priora','lada'), ('car_brand','kalina','lada'),
    ('car_brand','camry','toyota'), ('car_brand','corolla','toyota'),
    ('car_brand','rav4','toyota'), ('car_brand','land-cruiser','toyota'),
    ('car_brand','3-series','bmw'), ('car_brand','5-series','bmw'),
    ('car_brand','x3','bmw'), ('car_brand','x5','bmw'),
    ('phone_brand','iphone-15','apple'), ('phone_brand','iphone-14','apple'),
    ('phone_brand','galaxy-s24','samsung'), ('phone_brand','galaxy-a54','samsung'),
    ('phone_brand','redmi-note-13','xiaomi'), ('phone_brand','xiaomi-14','xiaomi'),
    ('laptop_brand','macbook-air-13','apple'), ('laptop_brand','macbook-pro-14','apple'),
    ('laptop_brand','thinkpad-x1','lenovo'),
    ('tv_brand','qled-55','samsung'), ('tv_brand','oled-65','lg')
  ) AS v(brand_key, model_code, brand_code)
)
UPDATE catalog_dict_items model
SET parent_id = brand.id
FROM model_links ml
JOIN catalog_dicts bd ON bd.key = ml.brand_key AND bd.category_id IS NULL
JOIN catalog_dict_items brand ON brand.dict_id = bd.id AND brand.code = ml.brand_code
JOIN catalog_dicts md ON md.key = CASE
    WHEN ml.brand_key = 'car_brand' THEN 'car_model'
    WHEN ml.brand_key = 'phone_brand' THEN 'phone_model'
    WHEN ml.brand_key = 'laptop_brand' THEN 'laptop_model'
    ELSE 'tv_model' END AND md.category_id IS NULL
WHERE model.dict_id = md.id AND model.code = ml.model_code;

INSERT INTO catalog_dict_items (dict_id, parent_id, name, slug, code, sort_order)
SELECT gd.id, model.id, v.name, v.code, v.code, v.sort_order
FROM (VALUES
  ('Granta 2011–2018','granta-1','granta-gen-1',1),
  ('Granta 2018–','granta-2','granta-gen-2',2),
  ('Camry XV70','camry-xv70','camry-xv70',1),
  ('3 Series F30','3-f30','3-f30',1)
) AS v(name, code, model_code, sort_order)
JOIN catalog_dicts gd ON gd.key = 'car_generation' AND gd.category_id IS NULL
JOIN catalog_dicts md ON md.key = 'car_model' AND md.category_id IS NULL
JOIN catalog_dict_items model ON model.dict_id = md.id AND model.code = v.model_code
ON CONFLICT (dict_id, slug) DO NOTHING;

INSERT INTO catalog_dict_items (dict_id, parent_id, name, slug, code, sort_order)
SELECT md.id, gen.id, v.name, v.code, v.code, v.sort_order
FROM (VALUES
  ('1.6 л / 87 л.с. / Механика','granta-16-mt','granta-16-mt',1),
  ('1.7 л / 90 л.с. / Автомат','granta-17-at','granta-17-at',2)
) AS v(name, code, gen_code, sort_order)
JOIN catalog_dicts md ON md.key = 'car_modification' AND md.category_id IS NULL
JOIN catalog_dicts gd ON gd.key = 'car_generation' AND gd.category_id IS NULL
JOIN catalog_dict_items gen ON gen.dict_id = gd.id AND gen.code = v.gen_code
ON CONFLICT (dict_id, slug) DO NOTHING;

-- ---------------------------------------------------------
-- 4. Уровни классификации для конкретных категорий
-- ---------------------------------------------------------
UPDATE categories c
SET levels = v.levels::jsonb
FROM (VALUES
  ('auto-cars', '[{"key":"brand","label":"Марка","dict":"car_brand","required":true},{"key":"model","label":"Модель","dict":"car_model","required":true,"depends_on":[{"key":"brand"}]},{"key":"generation","label":"Поколение","dict":"car_generation","required":false,"depends_on":[{"key":"model"}]},{"key":"modification","label":"Модификация","dict":"car_modification","required":false,"depends_on":[{"key":"generation"}]}]'),
  ('phones-smartphones', '[{"key":"brand","label":"Производитель","dict":"phone_brand","required":true},{"key":"model","label":"Модель","dict":"phone_model","required":true,"depends_on":[{"key":"brand"}]},{"key":"memory","label":"Объём памяти","dict":"phone_memory","required":false}]'),
  ('computers-laptops', '[{"key":"brand","label":"Производитель","dict":"laptop_brand","required":true},{"key":"model","label":"Модель","dict":"laptop_model","required":false,"depends_on":[{"key":"brand"}]},{"key":"cpu","label":"Процессор","dict":"cpu","required":false},{"key":"ram","label":"ОЗУ","dict":"ram","required":false},{"key":"storage","label":"Накопитель","dict":"storage","required":false}]'),
  ('electronics-tvs', '[{"key":"brand","label":"Производитель","dict":"tv_brand","required":true},{"key":"model","label":"Модель","dict":"tv_model","required":false,"depends_on":[{"key":"brand"}]},{"key":"diagonal","label":"Диагональ","dict":"tv_diagonal","required":false},{"key":"resolution","label":"Разрешение","dict":"tv_resolution","required":false}]'),
  ('realty-flats', '[{"key":"deal_type","label":"Тип сделки","dict":"realty_deal_type","required":true},{"key":"object_type","label":"Тип объекта","dict":"realty_object_type","required":true},{"key":"rooms","label":"Количество комнат","dict":"room_count","required":false}]'),
  ('clothes', '[{"key":"clothing_type","label":"Тип одежды","dict":"clothing_type","required":true},{"key":"brand","label":"Бренд","dict":"clothing_brand","required":false},{"key":"size","label":"Размер","dict":"clothing_size","required":false}]'),
  ('jobs-vacancies', '[{"key":"sphere","label":"Сфера деятельности","dict":"job_sphere","required":true},{"key":"profession","label":"Профессия","dict":"job_profession","required":true},{"key":"specialization","label":"Специализация","dict":"job_specialization","required":false},{"key":"employment","label":"Тип занятости","dict":"employment_type","required":false}]'),
  ('services', '[{"key":"service_category","label":"Категория услуги","dict":"service_category","required":true},{"key":"service_kind","label":"Вид услуги","dict":"service_kind","required":true},{"key":"specialization","label":"Специализация","dict":"service_specialization","required":false}]')
) AS v(slug, levels)
WHERE c.slug = v.slug;

-- ---------------------------------------------------------
-- 5. Характеристики: один реестр для публикации и поиска.
--    ON CONFLICT обновляет уже существующие ключи, не создавая дублей.
-- ---------------------------------------------------------
INSERT INTO category_filters
  (category_id, key, label, type, options, dict_id, is_required, is_filterable,
   show_in_form, show_in_card, is_sortable, depends_on, sensitive_kind, sort_order)
SELECT c.id, v.key, v.label, v.type, v.options::jsonb,
       (SELECT d.id FROM catalog_dicts d WHERE d.key = v.dict_key AND d.category_id IS NULL),
       v.required, v.filterable, true, v.card, v.sortable, v.depends::jsonb, v.sensitive, v.sort_order
FROM (VALUES
  ('auto-cars','brand','Марка','dictionary','[]','car_brand',true,true,true,true,'[]'::text,NULL,10),
  ('auto-cars','model','Модель','dictionary','[]','car_model',true,true,true,true,'[{"key":"brand"}]'::text,NULL,20),
  ('auto-cars','generation','Поколение','dictionary','[]','car_generation',false,true,true,true,'[{"key":"model"}]'::text,NULL,30),
  ('auto-cars','modification','Модификация','dictionary','[]','car_modification',false,true,true,true,'[{"key":"generation"}]'::text,NULL,40),
  ('auto-cars','year','Год выпуска','range','[]',NULL,true,true,true,true,'[]'::text,NULL,50),
  ('auto-cars','mileage','Пробег, км','range','[]',NULL,true,true,true,true,'[]'::text,NULL,60),
  ('auto-cars','body_type','Тип кузова','dictionary','[]','car_body_type',false,true,true,true,'[]'::text,NULL,70),
  ('auto-cars','engine_volume','Объём двигателя, л','range','[]',NULL,false,true,true,true,'[]'::text,NULL,80),
  ('auto-cars','power','Мощность, л.с.','range','[]',NULL,false,true,true,true,'[]'::text,NULL,90),
  ('auto-cars','fuel_type','Тип топлива','dictionary','[]','car_fuel',false,true,true,true,'[]'::text,NULL,100),
  ('auto-cars','transmission','Коробка передач','dictionary','[]','car_transmission',false,true,true,true,'[]'::text,NULL,110),
  ('auto-cars','drive_type','Привод','dictionary','[]','car_drive',false,true,true,true,'[]'::text,NULL,120),
  ('auto-cars','color','Цвет','dictionary','[]','color',false,true,true,true,'[]'::text,NULL,130),
  ('auto-cars','condition','Состояние','select','[{"value":"new","label":"Новый"},{"value":"used","label":"Б/у"}]',NULL,true,true,true,true,'[]'::text,NULL,140),
  ('auto-cars','steering','Руль','select','[{"value":"left","label":"Левый"},{"value":"right","label":"Правый"}]',NULL,false,true,true,false,'[]'::text,NULL,150),
  ('auto-cars','owners_count','Количество владельцев','number','[]',NULL,false,true,true,true,'[]'::text,NULL,160),
  ('auto-cars','vin','VIN','vin','[]',NULL,false,false,true,false,'[]'::text,'vin',170),
  ('auto-cars','state_number','Госномер','state_number','[]',NULL,false,false,true,false,'[]'::text,'state_number',180),

  ('phones-smartphones','brand','Производитель','dictionary','[]','phone_brand',true,true,true,true,'[]'::text,NULL,10),
  ('phones-smartphones','model','Модель','dictionary','[]','phone_model',true,true,true,true,'[{"key":"brand"}]'::text,NULL,20),
  ('phones-smartphones','memory','Память','dictionary','[]','phone_memory',false,true,true,true,'[]'::text,NULL,30),
  ('phones-smartphones','condition','Состояние','select','[{"value":"new","label":"Новый"},{"value":"used","label":"Б/у"}]',NULL,true,true,true,true,'[]'::text,NULL,40),
  ('phones-smartphones','color','Цвет','dictionary','[]','color',false,true,true,true,'[]'::text,NULL,50),

  ('computers-laptops','brand','Производитель','dictionary','[]','laptop_brand',true,true,true,true,'[]'::text,NULL,10),
  ('computers-laptops','model','Модель','dictionary','[]','laptop_model',false,true,true,true,'[{"key":"brand"}]'::text,NULL,20),
  ('computers-laptops','cpu','Процессор','dictionary','[]','cpu',false,true,true,true,'[]'::text,NULL,30),
  ('computers-laptops','ram','Оперативная память','dictionary','[]','ram',false,true,true,true,'[]'::text,NULL,40),
  ('computers-laptops','storage','Накопитель','dictionary','[]','storage',false,true,true,true,'[]'::text,NULL,50),
  ('computers-laptops','gpu','Видеокарта','dictionary','[]','gpu',false,true,true,true,'[]'::text,NULL,60),

  ('electronics-tvs','brand','Производитель','dictionary','[]','tv_brand',true,true,true,true,'[]'::text,NULL,10),
  ('electronics-tvs','model','Модель','dictionary','[]','tv_model',false,true,true,true,'[{"key":"brand"}]'::text,NULL,20),
  ('electronics-tvs','diagonal','Диагональ','dictionary','[]','tv_diagonal',false,true,true,true,'[]'::text,NULL,30),
  ('electronics-tvs','resolution','Разрешение','dictionary','[]','tv_resolution',false,true,true,true,'[]'::text,NULL,40),
  ('electronics-tvs','screen_type','Тип экрана','dictionary','[]','tv_screen_type',false,true,true,true,'[]'::text,NULL,50),

  ('realty-flats','deal_type','Тип сделки','dictionary','[]','realty_deal_type',true,true,true,true,'[]'::text,NULL,10),
  ('realty-flats','object_type','Тип объекта','dictionary','[]','realty_object_type',true,true,true,true,'[]'::text,NULL,20),
  ('realty-flats','rooms','Количество комнат','dictionary','[]','room_count',false,true,true,true,'[]'::text,NULL,30),
  ('realty-flats','area','Площадь, м²','range','[]',NULL,true,true,true,true,'[]'::text,NULL,40),
  ('realty-flats','floor','Этаж','number','[]',NULL,false,true,true,true,'[]'::text,NULL,50),
  ('realty-flats','floors_total','Этажность','number','[]',NULL,false,true,true,true,'[]'::text,NULL,60),
  ('realty-flats','house_type','Тип дома','select','[{"value":"brick","label":"Кирпичный"},{"value":"panel","label":"Панельный"},{"value":"monolith","label":"Монолитный"}]',NULL,false,true,true,true,'[]'::text,NULL,70),
  ('realty-flats','condition','Состояние','select','[{"value":"new","label":"Новое"},{"value":"good","label":"Хорошее"},{"value":"needs_repair","label":"Требует ремонта"}]',NULL,false,true,true,true,'[]'::text,NULL,80),

  ('clothes','clothing_type','Тип одежды','dictionary','[]','clothing_type',true,true,true,true,'[]'::text,NULL,10),
  ('clothes','brand','Бренд','dictionary','[]','clothing_brand',false,true,true,true,'[]'::text,NULL,20),
  ('clothes','size','Размер','dictionary','[]','clothing_size',false,true,true,true,'[]'::text,NULL,30),
  ('clothes','color','Цвет','dictionary','[]','color',false,true,true,true,'[]'::text,NULL,40),
  ('clothes','material','Материал','dictionary','[]','material',false,true,true,true,'[]'::text,NULL,50),
  ('clothes','condition','Состояние','select','[{"value":"new","label":"Новое"},{"value":"used","label":"Б/у"}]',NULL,true,true,true,true,'[]'::text,NULL,60),

  ('jobs-vacancies','sphere','Сфера деятельности','dictionary','[]','job_sphere',true,true,true,true,'[]'::text,NULL,10),
  ('jobs-vacancies','profession','Профессия','dictionary','[]','job_profession',true,true,true,true,'[]'::text,NULL,20),
  ('jobs-vacancies','specialization','Специализация','dictionary','[]','job_specialization',false,true,true,true,'[{"key":"profession"}]'::text,NULL,30),
  ('jobs-vacancies','employment','Тип занятости','dictionary','[]','employment_type',false,true,true,true,'[]'::text,NULL,40),
  ('jobs-vacancies','salary_min','Зарплата от','number','[]',NULL,false,true,true,true,'[]'::text,NULL,50),

  ('services','service_category','Категория услуги','dictionary','[]','service_category',true,true,true,true,'[]'::text,NULL,10),
  ('services','service_kind','Вид услуги','dictionary','[]','service_kind',true,true,true,true,'[{"key":"service_category"}]'::text,NULL,20),
  ('services','specialization','Специализация','dictionary','[]','service_specialization',false,true,true,true,'[]'::text,NULL,30)
) AS v(slug, key, label, type, options, dict_key, required, filterable, card, sortable, depends, sensitive, sort_order)
JOIN categories c ON c.slug = v.slug
ON CONFLICT (category_id, key) DO UPDATE SET
  label = EXCLUDED.label,
  type = EXCLUDED.type,
  dict_id = EXCLUDED.dict_id,
  is_required = EXCLUDED.is_required,
  is_filterable = EXCLUDED.is_filterable,
  show_in_form = EXCLUDED.show_in_form,
  show_in_card = EXCLUDED.show_in_card,
  is_sortable = EXCLUDED.is_sortable,
  depends_on = EXCLUDED.depends_on,
  sensitive_kind = EXCLUDED.sensitive_kind,
  sort_order = EXCLUDED.sort_order,
  options = CASE WHEN EXCLUDED.options <> '[]'::jsonb THEN EXCLUDED.options
                 ELSE category_filters.options END;

-- ---------------------------------------------------------
-- 6. Аккуратное сопоставление старых текстовых значений со справочником.
--    Только точное имя, встречающееся один раз во всём справочнике.
-- ---------------------------------------------------------
UPDATE listing_filter_values lfv
SET dict_item_id = item.id
FROM category_filters cf
JOIN catalog_dicts d ON d.key = 'car_brand' AND d.category_id IS NULL
JOIN catalog_dict_items item ON item.dict_id = d.id
WHERE lfv.filter_id = cf.id
  AND cf.key = 'brand'
  AND lfv.dict_item_id IS NULL
  AND lfv.value_text IS NOT NULL
  AND lower(btrim(lfv.value_text)) = lower(item.name)
  AND (SELECT count(*) FROM catalog_dict_items x
       WHERE x.dict_id = d.id AND lower(x.name) = lower(btrim(lfv.value_text))) = 1;
