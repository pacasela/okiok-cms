/*
# Seed reference data (idempotent)

Fills:
- site_settings singleton (id=1)
- 4 promotion tariffs (boost, color, vip, top-pin)
- 13 root categories + 29 subcategories

All inserts use ON CONFLICT DO NOTHING so the script can be re-run safely.
*/

-- =========================================================
-- SEED SITE SETTINGS
-- =========================================================
INSERT INTO site_settings (id, site_name, logo, contact_email, contact_phone, rules, hero_title, hero_subtitle)
VALUES (1, 'Объявления', '', 'support@obyavleniya.ru', '+7 800 000-00-00',
  'Запрещается размещать объявления, нарушающие законодательство РФ. Запрещены оскорбления, спам и обман покупателей. Объявление должно содержать достоверную информацию о товаре или услуге.',
  'Найдите всё, что нужно', 'Тысячи объявлений по всей стране')
ON CONFLICT (id) DO NOTHING;

-- =========================================================
-- SEED PROMOTIONS
-- =========================================================
INSERT INTO promotions (name, slug, description, price, duration_days, color, sort_order, is_active) VALUES
  ('Поднятие объявления', 'boost', 'Поднимает ваше объявление в начало списка', 99, 1, '', 1, true),
  ('Выделение цветом', 'color', 'Выделяет объявление цветной рамкой', 149, 7, '#f59e0b', 2, true),
  ('VIP объявление', 'vip', 'Показ в блоке рекомендуемых на главной', 299, 7, '#10b981', 3, true),
  ('Закрепление сверху', 'top-pin', 'Закрепляет объявление на первой позиции', 499, 3, '#ef4444', 4, true)
ON CONFLICT (slug) DO NOTHING;

-- =========================================================
-- SEED CATEGORIES (13 root)
-- =========================================================
INSERT INTO categories (name, slug, icon, sort_order) VALUES
  ('Автомобили', 'auto', 'Car', 1),
  ('Недвижимость', 'realty', 'Home', 2),
  ('Работа', 'jobs', 'Briefcase', 3),
  ('Услуги', 'services', 'Wrench', 4),
  ('Электроника', 'electronics', 'Tv', 5),
  ('Телефоны', 'phones', 'Smartphone', 6),
  ('Компьютеры', 'computers', 'Laptop', 7),
  ('Одежда', 'clothes', 'Shirt', 8),
  ('Дом и сад', 'home-garden', 'TreePine', 9),
  ('Животные', 'animals', 'PawPrint', 10),
  ('Детские товары', 'kids', 'Baby', 11),
  ('Хобби', 'hobby', 'Music', 12),
  ('Другое', 'other', 'Package', 13)
ON CONFLICT (slug) DO NOTHING;

-- =========================================================
-- SEED SUBCATEGORIES (29)
-- parent_id resolved via parent slug subquery
-- =========================================================
INSERT INTO categories (name, slug, icon, parent_id, sort_order)
SELECT s.sub_name, s.sub_slug, s.sub_icon, c.id, s.sub_sort
FROM (VALUES
  ('Легковые автомобили', 'auto-cars', 'Car', 'auto', 1),
  ('Грузовики', 'auto-trucks', 'Truck', 'auto', 2),
  ('Мотоциклы', 'auto-moto', 'Bike', 'auto', 3),
  ('Запчасти', 'auto-parts', 'Cog', 'auto', 4),
  ('Квартиры', 'realty-flats', 'Building', 'realty', 1),
  ('Дома', 'realty-houses', 'Home', 'realty', 2),
  ('Земля', 'realty-land', 'Trees', 'realty', 3),
  ('Коммерческая', 'realty-commercial', 'Store', 'realty', 4),
  ('Вакансии', 'jobs-vacancies', 'Briefcase', 'jobs', 1),
  ('Резюме', 'jobs-resumes', 'FileText', 'jobs', 2),
  ('Ремонт', 'services-repair', 'Wrench', 'services', 1),
  ('Клининг', 'services-cleaning', 'Sparkles', 'services', 2),
  ('Перевозки', 'services-transport', 'Truck', 'services', 3),
  ('Ноутбуки', 'computers-laptops', 'Laptop', 'computers', 1),
  ('Компьютеры', 'computers-pc', 'Monitor', 'computers', 2),
  ('Комплектующие', 'computers-parts', 'Cpu', 'computers', 3),
  ('Смартфоны', 'phones-smartphones', 'Smartphone', 'phones', 1),
  ('Аксессуары', 'phones-accessories', 'Headphones', 'phones', 2),
  ('Мужская', 'clothes-men', 'Shirt', 'clothes', 1),
  ('Женская', 'clothes-women', 'Shirt', 'clothes', 2),
  ('Мебель', 'home-garden-furniture', 'Sofa', 'home-garden', 1),
  ('Инструменты', 'home-garden-tools', 'Hammer', 'home-garden', 2),
  ('Собаки', 'animals-dogs', 'Dog', 'animals', 1),
  ('Кошки', 'animals-cats', 'Cat', 'animals', 2),
  ('Игрушки', 'kids-toys', 'ToyBrick', 'kids', 1),
  ('Детская одежда', 'kids-clothes', 'Baby', 'kids', 2),
  ('Спорт', 'hobby-sport', 'Dumbbell', 'hobby', 1),
  ('Музыка', 'hobby-music', 'Music', 'hobby', 2),
  ('Книги', 'hobby-books', 'Book', 'hobby', 3)
) AS s(sub_name, sub_slug, sub_icon, parent_slug, sub_sort)
JOIN categories c ON c.slug = s.parent_slug
ON CONFLICT (slug) DO NOTHING;