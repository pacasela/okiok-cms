/*
# Storage policies + seed reference data

## Storage
- Bucket 'listings-images' is public (created via execute_sql).
- Add policies so authenticated users can upload to a user-scoped path,
  and anyone can read (bucket is public, but policies make it explicit).

## Seed data
- 13 categories (Автомобили, Недвижимость, Работа, Услуги, Электроника,
  Телефоны, Компьютеры, Одежда, Дом и сад, Животные, Детские товары,
  Хобби, Другое) with subcategories under the main ones.
- Singleton site_settings row (id=1).
- 4 promotion tariffs (boost, color, vip, top-pin).
*/

-- =========================================================
-- STORAGE POLICIES
-- =========================================================
DROP POLICY IF EXISTS "listing_images_public_read" ON storage.objects;
CREATE POLICY "listing_images_public_read" ON storage.objects FOR SELECT
  TO anon, authenticated USING (bucket_id = 'listings-images');

DROP POLICY IF EXISTS "listing_images_owner_insert" ON storage.objects;
CREATE POLICY "listing_images_owner_insert" ON storage.objects FOR INSERT
  TO authenticated WITH CHECK (
    bucket_id = 'listings-images'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "listing_images_owner_update" ON storage.objects;
CREATE POLICY "listing_images_owner_update" ON storage.objects FOR UPDATE
  TO authenticated USING (
    bucket_id = 'listings-images'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "listing_images_owner_delete" ON storage.objects;
CREATE POLICY "listing_images_owner_delete" ON storage.objects FOR DELETE
  TO authenticated USING (
    bucket_id = 'listings-images'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- =========================================================
-- SEED SITE SETTINGS
-- =========================================================
INSERT INTO public.site_settings (id, site_name, logo, contact_email, contact_phone, rules, hero_title, hero_subtitle)
VALUES (1, 'Объявления', '', 'support@obyavleniya.ru', '+7 800 000-00-00',
  'Запрещается размещать объявления, нарушающие законодательство РФ. Запрещены оскорбления, спам и обман покупателей. Объявление должно содержать достоверную информацию о товаре или услуге.',
  'Найдите всё, что нужно', 'Тысячи объявлений по всей стране')
ON CONFLICT (id) DO NOTHING;

-- =========================================================
-- SEED PROMOTIONS
-- =========================================================
INSERT INTO public.promotions (name, slug, description, price, duration_days, color, sort_order, is_active) VALUES
  ('Поднятие объявления', 'boost', 'Поднимает ваше объявление в начало списка', 99, 1, '', 1, true),
  ('Выделение цветом', 'color', 'Выделяет объявление цветной рамкой', 149, 7, '#f59e0b', 2, true),
  ('VIP объявление', 'vip', 'Показ в блоке рекомендуемых на главной', 299, 7, '#10b981', 3, true),
  ('Закрепление сверху', 'top-pin', 'Закрепляет объявление на первой позиции', 499, 3, '#ef4444', 4, true)
ON CONFLICT (slug) DO NOTHING;

-- =========================================================
-- SEED CATEGORIES (with subcategories)
-- =========================================================
INSERT INTO public.categories (name, slug, icon, sort_order) VALUES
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

-- Subcategories (parent_id set via subquery on parent slug)
INSERT INTO public.categories (name, slug, icon, parent_id, sort_order)
SELECT s.sub_name, s.sub_slug, s.sub_icon, c.id, s.sub_sort
FROM (VALUES
  ('Легковые', 'auto-cars', 'Car', 'auto', 1),
  ('Грузовики', 'auto-trucks', 'Truck', 'auto', 2),
  ('Мото', 'auto-moto', 'Bike', 'auto', 3),
  ('Запчасти', 'auto-parts', 'Cog', 'auto', 4),
  ('Квартиры', 'realty-flats', 'Building', 'realty', 1),
  ('Дома', 'realty-houses', 'Home', 'realty', 2),
  ('Участки', 'realty-land', 'Trees', 'realty', 3),
  ('Коммерческая', 'realty-commercial', 'Store', 'realty', 4),
  ('Вакансии', 'jobs-vacancies', 'Briefcase', 'jobs', 1),
  ('Резюме', 'jobs-resumes', 'FileText', 'jobs', 2),
  ('Ремонт', 'services-repair', 'Wrench', 'services', 1),
  ('Уборка', 'services-cleaning', 'Sparkles', 'services', 2),
  ('Перевозки', 'services-transport', 'Truck', 'services', 3),
  ('Ноутбуки', 'computers-laptops', 'Laptop', 'computers', 1),
  ('ПК', 'computers-pc', 'Monitor', 'computers', 2),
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
  ('Одежда детская', 'kids-clothes', 'Baby', 'kids', 2),
  ('Спорт', 'hobby-sport', 'Dumbbell', 'hobby', 1),
  ('Музыка', 'hobby-music', 'Music', 'hobby', 2),
  ('Книги', 'hobby-books', 'Book', 'hobby', 3)
) AS s(sub_name, sub_slug, sub_icon, parent_slug, sub_sort)
JOIN public.categories c ON c.slug = s.parent_slug
ON CONFLICT (slug) DO NOTHING;
