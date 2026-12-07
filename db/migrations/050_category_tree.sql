-- =========================================================
-- 050_category_tree.sql — расширение дерева категорий
--
-- Было 13 корневых категорий и 29 подкатегорий, причём «Электроника»,
-- «Телефоны» и «Другое» вообще без подразделов, а в «Работе»/«Услугах»
-- не хватало половины обычных разделов.
--
-- Ничего не удаляем и не переименовываем: только добавляем новые строки.
-- Идемпотентно — повторный прогон ничего не дублирует.
--
-- Иконки — имена из lucide-react (как у существующих категорий).
-- =========================================================

-- ---------- Новые корневые категории ----------
INSERT INTO categories (name, slug, icon, parent_id, sort_order)
SELECT v.name, v.slug, v.icon, NULL, v.sort_order
FROM (VALUES
  ('Стройматериалы', 'building',        'Construction', 14),
  ('Для бизнеса',    'business',        'Store',        15)
) AS v(name, slug, icon, sort_order)
ON CONFLICT (slug) DO NOTHING;

-- ---------- Подкатегории существующих категорий ----------
-- Легковые/грузовые/мото/запчасти у «Автомобилей» уже есть — добавляем
-- недостающие разделы.
INSERT INTO categories (name, slug, icon, parent_id, sort_order)
SELECT v.name, v.slug, v.icon, p.id, v.sort_order
FROM (VALUES
  -- Автомобили
  ('Шины, диски и РУ',      'auto-wheels',       'CircleDot',   'auto',            50),
  ('Спецтехника',           'auto-special',      'Construction','auto',            60),
  ('Водный транспорт',      'auto-water',        'Ship',        'auto',            70),
  ('Прицепы и полуприцепы', 'auto-trailers',     'Truck',       'auto',            80),

  -- Недвижимость
  ('Гаражи и парковки',      'realty-garages',    'Warehouse',   'realty',          50),

  -- Работа
  ('Фриланс и подработка',  'jobs-freelance',    'Laptop',      'jobs',            50),

  -- Услуги
  ('Строительство и отделка', 'services-building',  'Hammer',        'services', 50),
  ('Ремонт техники',           'services-tech-repair','Cog',           'services', 60),
  ('Красота и здоровье',       'services-beauty',     'Sparkles',      'services', 70),
  ('Юридические услуги',       'services-legal',      'Scale',         'services', 80),
  ('Компьютерные услуги',      'services-computer',   'Monitor',       'services', 90),
  ('Обучение и репетиторы',    'services-education',  'GraduationCap', 'services', 100),
  ('Фото- и видеосъёмка',      'services-photo',      'Camera',        'services', 110),
  ('Домашний мастер',          'services-home-master','Drill',         'services', 120),
  ('Вывоз мусора и утилизация','services-waste',      'Recycle',       'services', 130),
  ('Передержка и выгул животных','services-pet-care',  'PawPrint',      'services', 140),

  -- Электроника (подразделов не было вообще)
  ('Телевизоры и видео',      'electronics-tv',       'Tv',        'electronics', 50),
  ('Аудиотехника',            'electronics-audio',    'Headphones', 'electronics', 60),
  ('Фотоаппараты и камеры',   'electronics-photo',    'Camera',     'electronics', 70),
  ('Игровые приставки',       'electronics-consoles', 'Gamepad2',   'electronics', 80),
  ('Умный дом и безопасность','electronics-smart',     'Shield',     'electronics', 90),
  ('Прочая электроника',      'electronics-other',     'Cpu',        'electronics', 100),

  -- Телефоны
  ('Планшеты',                'phones-tablets',    'Tablet', 'phones', 50),
  ('Умные часы и браслеты',   'phones-watches',    'Watch',  'phones', 60),

  -- Компьютеры
  ('Мониторы',                'computers-monitors',  'Monitor',  'computers', 50),
  ('Принтеры и МФУ',          'computers-printers',  'Printer',  'computers', 60),
  ('Периферия',               'computers-peripherals','Keyboard', 'computers', 70),
  ('Сетевое оборудование',    'computers-network',   'Server',   'computers', 80),
  ('Оргтехника и офис',       'computers-office',    'FileText', 'computers', 90),

  -- Одежда
  ('Обувь',                   'clothes-shoes',     'Footprints',  'clothes', 50),
  ('Сумки и аксессуары',      'clothes-bags',      'ShoppingBag', 'clothes', 60),
  ('Свадебные и праздничные', 'clothes-wedding',   'Gem',         'clothes', 70),
  ('Рабочая и спецодежда',    'clothes-work',      'HardHat',     'clothes', 80),

  -- Дом и сад
  ('Бытовая техника',        'home-appliances',   'WashingMachine', 'home-garden', 50),
  ('Кухня и посуда',          'home-kitchen',      'CookingPot',     'home-garden', 60),
  ('Освещение',               'home-lighting',     'Lightbulb',     'home-garden', 70),
  ('Текстиль и шторы',        'home-textile',      'Sofa',          'home-garden', 80),
  ('Декор и интерьер',        'home-decor',        'LampDesk',      'home-garden', 90),
  ('Садовый инвентарь',       'home-garden-tools2','Trees',         'home-garden', 100),
  ('Растения и семена',       'home-plants',       'Sprout',        'home-garden', 110),
  ('Топливо и уголь',         'home-fuel',         'Flame',         'home-garden', 120),
  ('Системы хранения',        'home-storage',      'Archive',       'home-garden', 130),

  -- Животные
  ('Птицы',                   'animals-birds',     'Bird',   'animals', 50),
  ('Рыбы и аквариум',         'animals-fish',      'Fish',   'animals', 60),
  ('Грызуны',                 'animals-rodents',   'Rabbit', 'animals', 70),
  ('Лошади и сельхозживотные', 'animals-farm',      'Bone',   'animals', 80),
  ('Зоотовары и корм',        'animals-goods',     'Bone',   'animals', 90),

  -- Детские товары
  ('Коляски',                 'kids-strollers',    'Baby',     'kids', 50),
  ('Автокресла',              'kids-car-seats',    'Car',      'kids', 60),
  ('Детская мебель',          'kids-furniture',    'Bed',      'kids', 70),
  ('Детское питание',         'kids-food',         'Milk',     'kids', 80),
  ('Спорт и активный отдых',  'kids-sport',        'Dumbbell', 'kids', 90),
  ('Развивающие игры и книги','kids-learning',     'BookOpen', 'kids', 100),
  ('Стульчики и манежи',      'kids-feeding',      'Blocks',   'kids', 110),
  ('Товары для праздника',    'kids-party',        'Gift',     'kids', 120),

  -- Хобби
  ('Рыбалка и охота',         'hobby-fishing',     'Fish',     'hobby', 50),
  ('Фотография и видео',      'hobby-photo',       'Camera',   'hobby', 60),
  ('Творчество и рукоделие',  'hobby-crafts',      'Palette',  'hobby', 70),
  ('Настольные игры',         'hobby-boardgames',  'Puzzle',   'hobby', 80),
  ('Туризм и походы',         'hobby-tourism',     'Mountain', 'hobby', 90),
  ('Антиквариат и коллекции', 'hobby-collecting',  'Gem',      'hobby', 100),

  -- Другое
  ('Всё свободно',            'other-free',        'Gift',            'other', 50),
  ('Обмен',                   'other-exchange',    'ArrowLeftRight',  'other', 60),
  ('Потерянные и найденные',  'other-lost-found',  'HelpCircle',      'other', 70),
  ('Отдаю даром / расходники','other-misc',        'Package',         'other', 80),

  -- Стройматериалы (новая корневая)
  ('Стеновые материалы',      'building-walls',    'BrickWall',     'building', 50),
  ('Кровля и фасад',          'building-roof',     'PanelsTopLeft', 'building', 60),
  ('Окна и двери',            'building-doors',    'DoorOpen',      'building', 70),
  ('Сантехника и трубы',      'building-plumbing', 'Bath',          'building', 80),
  ('Электромонтаж',           'building-electric', 'Zap',           'building', 90),
  ('Пиломатериалы',           'building-timber',   'Ruler',         'building', 100),
  ('Отделочные материалы',     'building-finishing','PaintRoller',   'building', 110),
  ('Металлопрокат',           'building-metal',    'Boxes',         'building', 120),

  -- Для бизнеса (новая корневая)
  ('Оборудование',            'business-equipment','Cog',    'business', 50),
  ('Торговое оборудование',   'business-trade',    'Store',  'business', 60),
  ('Готовый бизнес',          'business-ready',    'Wallet', 'business', 70),
  ('Производство',            'business-production','Factory','business',80),
  ('Оптовые товары',          'business-wholesale','Boxes',  'business', 90)
) AS v(name, slug, icon, parent_slug, sort_order)
JOIN categories p ON p.slug = v.parent_slug
ON CONFLICT (slug) DO NOTHING;