/*
# Seed demo companies (8), stories, posts + business profiles (idempotent)

Creates demo business profiles (if none exist), 8 demo companies with full
profiles, 2-3 stories each and 1 pinned post each. Source: Supabase migration
supabase/migrations/20260807090416_seed_demo_companies_v2.sql.

All inserts are idempotent:
- profiles: guarded by WHERE NOT EXISTS (email has no unique constraint)
- companies: ON CONFLICT (slug) DO NOTHING
- stories/posts: fixed UUID PKs + ON CONFLICT (id) DO NOTHING
*/

-- =========================================================
-- DEMO BUSINESS PROFILES
-- Login via these is not required (password_hash stays ''). They exist
-- so companies.user_id FK resolves. Guarded by NOT EXISTS on email.
-- =========================================================
INSERT INTO profiles (id, email, password_hash, name, phone, role, business_name, business_logo, business_description)
SELECT * FROM (VALUES
  ('11111111-1111-1111-1111-111111111101'::uuid, 'demo.aleksandr@demo.ru', '', 'Александр', '+79990000001', 'business', 'Недвижимость Профи', '', 'Агентство недвижимости'),
  ('11111111-1111-1111-1111-111111111103'::uuid, 'demo.ivan@demo.ru', '', 'Иван', '+79990000003', 'business', 'АвтоСток Москва', '', 'Дилер б/у автомобилей'),
  ('11111111-1111-1111-1111-111111111105'::uuid, 'demo.marina@demo.ru', '', 'Марина', '+79990000005', 'business', 'МебельДом', '', 'Мебельный магазин'),
  ('11111111-1111-1111-1111-111111111107'::uuid, 'demo.dmitriy@demo.ru', '', 'Дмитрий', '+79990000007', 'business', 'ТехноМир', '', 'Магазин электроники'),
  ('11111111-1111-1111-1111-111111111109'::uuid, 'demo.olga@demo.ru', '', 'Ольга', '+79990000009', 'business', 'СтильМода', '', 'Бутик одежды'),
  ('11111111-1111-1111-1111-111111111111'::uuid, 'demo.sergey@demo.ru', '', 'Сергей', '+79990000011', 'business', 'АвтоСервис Про', '', 'Автосервис'),
  ('11111111-1111-1111-1111-111111111113'::uuid, 'demo.natalia@demo.ru', '', 'Наталья', '+79990000013', 'business', 'ДетскийМир', '', 'Детские товары'),
  ('11111111-1111-1111-1111-111111111115'::uuid, 'demo.pavel@demo.ru', '', 'Павел', '+79990000015', 'business', 'СпортТовары', '', 'Спортивные товары')
) AS v(id, email, password_hash, name, phone, role, business_name, business_logo, business_description)
WHERE NOT EXISTS (SELECT 1 FROM profiles p WHERE p.email = v.email);

-- =========================================================
-- DEMO COMPANIES (8)
-- =========================================================
INSERT INTO companies (user_id, name, slug, logo, cover_image, description, phone, email, website, address, working_hours, social_links, rating, reviews_count, is_verified, is_active)
SELECT
  (SELECT id FROM profiles WHERE email = 'demo.ivan@demo.ru'),
  'АвтоСток Москва', 'avtostok-moskva',
  'https://images.pexels.com/photos/4062484/pexels-photo-4062484.jpeg?auto=compress&cs=tinysrgb&h=200&w=200',
  'https://images.pexels.com/photos/164634/pexels-photo-164634.jpeg?auto=compress&cs=tinysrgb&h=400&w=940',
  'Крупнейший дилер б/у автомобилей в Москве. Более 500 авто в наличии. Проверка по 150 пунктам, гарантия 1 год, выкуп авто за 15 минут.',
  '+74951234567', 'sales@avtostok.ru', 'https://avtostok.ru',
  'Москва, Варшавское шоссе, 170',
  '{"mon":"9-21","tue":"9-21","wed":"9-21","thu":"9-21","fri":"9-21","sat":"10-20","sun":"11-18"}'::jsonb,
  '[{"platform":"vk","url":"https://vk.com/avtostok"},{"platform":"telegram","url":"https://t.me/avtostok"}]'::jsonb,
  4.8, 120, true, true
UNION ALL
SELECT
  (SELECT id FROM profiles WHERE email = 'demo.dmitriy@demo.ru'),
  'ТехноМир', 'tehnomir',
  'https://images.pexels.com/photos/12968298/pexels-photo-12968298.jpeg?auto=compress&cs=tinysrgb&h=200&w=200',
  'https://images.pexels.com/photos/17565491/pexels-photo-17565491.jpeg?auto=compress&cs=tinysrgb&h=400&w=940',
  'Магазин электроники и бытовой техники. Смартфоны, ноутбуки, гаджеты. Гарантия на весь товар. Доставка по всей России.',
  '+78005553535', 'info@tehnomir.ru', 'https://tehnomir.ru',
  'Санкт-Петербург, Невский проспект, 100',
  '{"mon":"10-22","tue":"10-22","wed":"10-22","thu":"10-22","fri":"10-22","sat":"10-22","sun":"11-20"}'::jsonb,
  '[{"platform":"vk","url":"https://vk.com/tehnomir"},{"platform":"youtube","url":"https://youtube.com/tehnomir"}]'::jsonb,
  4.6, 98, true, true
UNION ALL
SELECT
  (SELECT id FROM profiles WHERE email = 'demo.aleksandr@demo.ru'),
  'Недвижимость Профи', 'nedvizhimost-profi',
  'https://images.pexels.com/photos/15202224/pexels-photo-15202224.jpeg?auto=compress&cs=tinysrgb&h=200&w=200',
  'https://images.pexels.com/photos/934586/pexels-photo-934586.jpeg?auto=compress&cs=tinysrgb&h=400&w=940',
  'Агентство недвижимости. Помощь в покупке, продаже и аренде квартир. Юридическое сопровождение сделок. 15 лет на рынке.',
  '+74957654321', 'home@nedvizhimost-profi.ru', 'https://nedvizhimost-profi.ru',
  'Москва, Тверская, 12',
  '{"mon":"9-19","tue":"9-19","wed":"9-19","thu":"9-19","fri":"9-19","sat":"10-17","sun":"closed"}'::jsonb,
  '[]'::jsonb,
  4.9, 210, true, true
UNION ALL
SELECT
  (SELECT id FROM profiles WHERE email = 'demo.marina@demo.ru'),
  'МебельДом', 'mebeldom',
  'https://images.pexels.com/photos/6758238/pexels-photo-6758238.jpeg?auto=compress&cs=tinysrgb&h=200&w=200',
  'https://images.pexels.com/photos/5486162/pexels-photo-5486162.jpeg?auto=compress&cs=tinysrgb&h=400&w=940',
  'Мебельный магазин. Диваны, кровати, шкафы, кухонные гарнитуры. Доставка и сборка. Собственное производство.',
  '+73434567890', 'shop@mebeldom.ru', 'https://mebeldom.ru',
  'Екатеринбург, Малышева, 28',
  '{"mon":"10-20","tue":"10-20","wed":"10-20","thu":"10-20","fri":"10-20","sat":"10-18","sun":"11-17"}'::jsonb,
  '[{"platform":"vk","url":"https://vk.com/mebeldom"},{"platform":"instagram","url":"https://instagram.com/mebeldom"}]'::jsonb,
  4.3, 64, false, true
UNION ALL
SELECT
  (SELECT id FROM profiles WHERE email = 'demo.olga@demo.ru'),
  'СтильМода', 'stilmoda',
  'https://images.pexels.com/photos/8386651/pexels-photo-8386651.jpeg?auto=compress&cs=tinysrgb&h=200&w=200',
  'https://images.pexels.com/photos/5531542/pexels-photo-5531542.jpeg?auto=compress&cs=tinysrgb&h=400&w=940',
  'Бутик модной одежды. Мужская и женская одежда, обувь, аксессуары. Новые коллекции каждый сезон.',
  '+78467778899', 'fashion@stilmoda.ru', 'https://stilmoda.ru',
  'Самара, Ленинградская, 45',
  '{"mon":"10-21","tue":"10-21","wed":"10-21","thu":"10-21","fri":"10-21","sat":"10-21","sun":"11-19"}'::jsonb,
  '[{"platform":"instagram","url":"https://instagram.com/stilmoda"},{"platform":"vk","url":"https://vk.com/stilmoda"}]'::jsonb,
  4.5, 77, false, true
UNION ALL
SELECT
  (SELECT id FROM profiles WHERE email = 'demo.sergey@demo.ru'),
  'АвтоСервис Про', 'avtoservis-pro',
  'https://images.pexels.com/photos/18108314/pexels-photo-18108314.jpeg?auto=compress&cs=tinysrgb&h=200&w=200',
  'https://images.pexels.com/photos/36261943/pexels-photo-36261943.jpeg?auto=compress&cs=tinysrgb&h=400&w=940',
  'Профессиональный автосервис. Диагностика, ремонт, ТО любых марок. Опытные мастера, оригинальные запчасти.',
  '+78632223344', 'service@avtoservis-pro.ru', 'https://avtoservis-pro.ru',
  'Ростов-на-Дону, Социалистическая, 200',
  '{"mon":"8-20","tue":"8-20","wed":"8-20","thu":"8-20","fri":"8-20","sat":"9-18","sun":"closed"}'::jsonb,
  '[]'::jsonb,
  4.7, 145, true, true
UNION ALL
SELECT
  (SELECT id FROM profiles WHERE email = 'demo.natalia@demo.ru'),
  'ДетскийМир', 'detsky-mir',
  'https://images.pexels.com/photos/189530/pexels-photo-189530.jpeg?auto=compress&cs=tinysrgb&h=200&w=200',
  'https://images.pexels.com/photos/3661391/pexels-photo-3661391.jpeg?auto=compress&cs=tinysrgb&h=400&w=940',
  'Магазин детских товаров. Игрушки, одежда, коляски, автокресла. Только сертифицированная продукция.',
  '+73472999887', 'kids@detsky-mir.ru', 'https://detsky-mir.ru',
  'Уфа, Проспект Октября, 50',
  '{"mon":"9-20","tue":"9-20","wed":"9-20","thu":"9-20","fri":"9-20","sat":"9-20","sun":"10-18"}'::jsonb,
  '[{"platform":"vk","url":"https://vk.com/detsky_mir"}]'::jsonb,
  4.4, 89, false, true
UNION ALL
SELECT
  (SELECT id FROM profiles WHERE email = 'demo.pavel@demo.ru'),
  'СпортТовары', 'sporttovary',
  'https://images.pexels.com/photos/12956080/pexels-photo-12956080.jpeg?auto=compress&cs=tinysrgb&h=200&w=200',
  'https://images.pexels.com/photos/5807683/pexels-photo-5807683.jpeg?auto=compress&cs=tinysrgb&h=400&w=940',
  'Магазин спортивных товаров. Велосипеды, тренажёры, инвентарь. Профессиональная консультация по подбору.',
  '+73522555006', 'sport@sporttovary.ru', 'https://sporttovary.ru',
  'Пермь, Ленина, 70',
  '{"mon":"10-20","tue":"10-20","wed":"10-20","thu":"10-20","fri":"10-20","sat":"10-18","sun":"11-17"}'::jsonb,
  '[]'::jsonb,
  4.2, 55, false, true
ON CONFLICT (slug) DO NOTHING;

-- =========================================================
-- STORIES (3 per company, fixed UUIDs -> idempotent)
--
-- Шопсы — только видео (сервер отклоняет картинки/HTML/аудио), поэтому
-- демо-записи ниже больше не используются: они оставлены только как
-- исторический сид картинок и закомментированы целиком.
-- =========================================================
/*
INSERT INTO company_stories (id, company_id, media_url, media_type, caption, expires_at, is_active, views)
SELECT * FROM (VALUES
  ('22222222-2222-2222-2222-000000000001'::uuid, (SELECT id FROM companies WHERE slug='avtostok-moskva'), 'https://images.pexels.com/photos/164634/pexels-photo-164634.jpeg?auto=compress&cs=tinysrgb&h=650&w=940', 'image', 'Новые поступления!', now() + interval '24 hours', true, 187),
  ('22222222-2222-2222-2222-000000000002'::uuid, (SELECT id FROM companies WHERE slug='avtostok-moskva'), 'https://images.pexels.com/photos/36729855/pexels-photo-36729855.jpeg?auto=compress&cs=tinysrgb&h=650&w=940', 'image', 'Специальное предложение', now() + interval '24 hours', true, 132),
  ('22222222-2222-2222-2222-000000000003'::uuid, (SELECT id FROM companies WHERE slug='avtostok-moskva'), 'https://images.pexels.com/photos/18108314/pexels-photo-18108314.jpeg?auto=compress&cs=tinysrgb&h=650&w=940', 'image', '500+ авто в наличии!', now() + interval '24 hours', true, 95),
  ('22222222-2222-2222-2222-000000000004'::uuid, (SELECT id FROM companies WHERE slug='tehnomir'), 'https://images.pexels.com/photos/164634/pexels-photo-164634.jpeg?auto=compress&cs=tinysrgb&h=650&w=940', 'image', 'Новые поступления!', now() + interval '24 hours', true, 176),
  ('22222222-2222-2222-2222-000000000005'::uuid, (SELECT id FROM companies WHERE slug='tehnomir'), 'https://images.pexels.com/photos/36729855/pexels-photo-36729855.jpeg?auto=compress&cs=tinysrgb&h=650&w=940', 'image', 'Специальное предложение', now() + interval '24 hours', true, 140),
  ('22222222-2222-2222-2222-000000000006'::uuid, (SELECT id FROM companies WHERE slug='tehnomir'), 'https://images.pexels.com/photos/10883732/pexels-photo-10883732.jpeg?auto=compress&cs=tinysrgb&h=650&w=940', 'image', 'iPhone 15 Pro в наличии!', now() + interval '24 hours', true, 121),
  ('22222222-2222-2222-2222-000000000007'::uuid, (SELECT id FROM companies WHERE slug='nedvizhimost-profi'), 'https://images.pexels.com/photos/164634/pexels-photo-164634.jpeg?auto=compress&cs=tinysrgb&h=650&w=940', 'image', 'Новые поступления!', now() + interval '24 hours', true, 88),
  ('22222222-2222-2222-2222-000000000008'::uuid, (SELECT id FROM companies WHERE slug='nedvizhimost-profi'), 'https://images.pexels.com/photos/36729855/pexels-photo-36729855.jpeg?auto=compress&cs=tinysrgb&h=650&w=940', 'image', 'Специальное предложение', now() + interval '24 hours', true, 74),
  ('22222222-2222-2222-2222-000000000009'::uuid, (SELECT id FROM companies WHERE slug='nedvizhimost-profi'), 'https://images.pexels.com/photos/7587828/pexels-photo-7587828.jpeg?auto=compress&cs=tinysrgb&h=650&w=940', 'image', 'Новые квартиры каждый день', now() + interval '24 hours', true, 103),
  ('22222222-2222-2222-2222-000000000010'::uuid, (SELECT id FROM companies WHERE slug='mebeldom'), 'https://images.pexels.com/photos/164634/pexels-photo-164634.jpeg?auto=compress&cs=tinysrgb&h=650&w=940', 'image', 'Новые поступления!', now() + interval '24 hours', true, 66),
  ('22222222-2222-2222-2222-000000000011'::uuid, (SELECT id FROM companies WHERE slug='mebeldom'), 'https://images.pexels.com/photos/36729855/pexels-photo-36729855.jpeg?auto=compress&cs=tinysrgb&h=650&w=940', 'image', 'Специальное предложение', now() + interval '24 hours', true, 59),
  ('22222222-2222-2222-2222-000000000012'::uuid, (SELECT id FROM companies WHERE slug='mebeldom'), 'https://images.pexels.com/photos/11295890/pexels-photo-11295890.jpeg?auto=compress&cs=tinysrgb&h=650&w=940', 'image', 'Скидки на диваны 30%', now() + interval '24 hours', true, 91),
  ('22222222-2222-2222-2222-000000000013'::uuid, (SELECT id FROM companies WHERE slug='stilmoda'), 'https://images.pexels.com/photos/164634/pexels-photo-164634.jpeg?auto=compress&cs=tinysrgb&h=650&w=940', 'image', 'Новые поступления!', now() + interval '24 hours', true, 148),
  ('22222222-2222-2222-2222-000000000014'::uuid, (SELECT id FROM companies WHERE slug='stilmoda'), 'https://images.pexels.com/photos/36729855/pexels-photo-36729855.jpeg?auto=compress&cs=tinysrgb&h=650&w=940', 'image', 'Специальное предложение', now() + interval '24 hours', true, 122),
  ('22222222-2222-2222-2222-000000000015'::uuid, (SELECT id FROM companies WHERE slug='stilmoda'), 'https://images.pexels.com/photos/8386646/pexels-photo-8386646.jpeg?auto=compress&cs=tinysrgb&h=650&w=940', 'image', 'Весенняя коллекция уже здесь', now() + interval '24 hours', true, 97),
  ('22222222-2222-2222-2222-000000000016'::uuid, (SELECT id FROM companies WHERE slug='avtoservis-pro'), 'https://images.pexels.com/photos/164634/pexels-photo-164634.jpeg?auto=compress&cs=tinysrgb&h=650&w=940', 'image', 'Новые поступления!', now() + interval '24 hours', true, 83),
  ('22222222-2222-2222-2222-000000000017'::uuid, (SELECT id FROM companies WHERE slug='avtoservis-pro'), 'https://images.pexels.com/photos/36729855/pexels-photo-36729855.jpeg?auto=compress&cs=tinysrgb&h=650&w=940', 'image', 'Специальное предложение', now() + interval '24 hours', true, 71),
  ('22222222-2222-2222-2222-000000000018'::uuid, (SELECT id FROM companies WHERE slug='avtoservis-pro'), 'https://images.pexels.com/photos/5807683/pexels-photo-5807683.jpeg?auto=compress&cs=tinysrgb&h=650&w=940', 'image', 'Бесплатная диагностика!', now() + interval '24 hours', true, 62),
  ('22222222-2222-2222-2222-000000000019'::uuid, (SELECT id FROM companies WHERE slug='detsky-mir'), 'https://images.pexels.com/photos/164634/pexels-photo-164634.jpeg?auto=compress&cs=tinysrgb&h=650&w=940', 'image', 'Новые поступления!', now() + interval '24 hours', true, 118),
  ('22222222-2222-2222-2222-000000000020'::uuid, (SELECT id FROM companies WHERE slug='detsky-mir'), 'https://images.pexels.com/photos/36729855/pexels-photo-36729855.jpeg?auto=compress&cs=tinysrgb&h=650&w=940', 'image', 'Специальное предложение', now() + interval '24 hours', true, 92),
  ('22222222-2222-2222-2222-000000000021'::uuid, (SELECT id FROM companies WHERE slug='detsky-mir'), 'https://images.pexels.com/photos/16299046/pexels-photo-16299046.jpeg?auto=compress&cs=tinysrgb&h=650&w=940', 'image', 'Игрушки для всех возрастов', now() + interval '24 hours', true, 106),
  ('22222222-2222-2222-2222-000000000022'::uuid, (SELECT id FROM companies WHERE slug='sporttovary'), 'https://images.pexels.com/photos/164634/pexels-photo-164634.jpeg?auto=compress&cs=tinysrgb&h=650&w=940', 'image', 'Новые поступления!', now() + interval '24 hours', true, 76),
  ('22222222-2222-2222-2222-000000000023'::uuid, (SELECT id FROM companies WHERE slug='sporttovary'), 'https://images.pexels.com/photos/36729855/pexels-photo-36729855.jpeg?auto=compress&cs=tinysrgb&h=650&w=940', 'image', 'Специальное предложение', now() + interval '24 hours', true, 53),
  ('22222222-2222-2222-2222-000000000024'::uuid, (SELECT id FROM companies WHERE slug='sporttovary'), 'https://images.pexels.com/photos/36450314/pexels-photo-36450314.jpeg?auto=compress&cs=tinysrgb&h=650&w=940', 'image', 'Велосипеды 2024 сезона', now() + interval '24 hours', true, 87)
) AS v(id, company_id, media_url, media_type, caption, expires_at, is_active, views)
ON CONFLICT (id) DO NOTHING;
*/

-- =========================================================
-- PINNED POSTS (1 per company, fixed UUIDs -> idempotent)
-- =========================================================
INSERT INTO company_posts (id, company_id, title, content, media_urls, is_pinned, views)
SELECT * FROM (VALUES
  ('33333333-3333-3333-3333-000000000001'::uuid, (SELECT id FROM companies WHERE slug='avtostok-moskva'), 'О нашем магазине', 'Добро пожаловать в АвтоСток! Более 500 проверенных автомобилей в наличии. Гарантия 1 год.', '["https://images.pexels.com/photos/164634/pexels-photo-164634.jpeg?auto=compress&cs=tinysrgb&h=650&w=940"]'::jsonb, true, 280),
  ('33333333-3333-3333-3333-000000000002'::uuid, (SELECT id FROM companies WHERE slug='tehnomir'), 'О нашем магазине', 'ТехноМир — поступил новый iPhone 15 Pro! Успей купить по лучшей цене.', '["https://images.pexels.com/photos/10883732/pexels-photo-10883732.jpeg?auto=compress&cs=tinysrgb&h=650&w=940"]'::jsonb, true, 240),
  ('33333333-3333-3333-3333-000000000003'::uuid, (SELECT id FROM companies WHERE slug='nedvizhimost-profi'), 'О нашем магазине', 'Недвижимость Профи — сняли новую квартиру в центре Москвы. Заходите!', '["https://images.pexels.com/photos/7587828/pexels-photo-7587828.jpeg?auto=compress&cs=tinysrgb&h=650&w=940"]'::jsonb, true, 330),
  ('33333333-3333-3333-3333-000000000004'::uuid, (SELECT id FROM companies WHERE slug='mebeldom'), 'О нашем магазине', 'МебельДом — новая коллекция диванов уже в продаже. Скидки до 30%.', '["https://images.pexels.com/photos/6758238/pexels-photo-6758238.jpeg?auto=compress&cs=tinysrgb&h=650&w=940"]'::jsonb, true, 195),
  ('33333333-3333-3333-3333-000000000005'::uuid, (SELECT id FROM companies WHERE slug='stilmoda'), 'О нашем магазине', 'СтильМода — весенняя коллекция уже в магазине. Новинки каждый день!', '["https://images.pexels.com/photos/8386651/pexels-photo-8386651.jpeg?auto=compress&cs=tinysrgb&h=650&w=940"]'::jsonb, true, 210),
  ('33333333-3333-3333-3333-000000000006'::uuid, (SELECT id FROM companies WHERE slug='avtoservis-pro'), 'О нашем магазине', 'АвтоСервис Про — бесплатная диагностика для новых клиентов!', '["https://images.pexels.com/photos/18108314/pexels-photo-18108314.jpeg?auto=compress&cs=tinysrgb&h=650&w=940"]'::jsonb, true, 175),
  ('33333333-3333-3333-3333-000000000007'::uuid, (SELECT id FROM companies WHERE slug='detsky-mir'), 'О нашем магазине', 'ДетскийМир — огромный выбор игрушек. Приходите всей семьёй!', '["https://images.pexels.com/photos/189530/pexels-photo-189530.jpeg?auto=compress&cs=tinysrgb&h=650&w=940"]'::jsonb, true, 260),
  ('33333333-3333-3333-3333-000000000008'::uuid, (SELECT id FROM companies WHERE slug='sporttovary'), 'О нашем магазине', 'СпортТовары — велосипеды сезона 2024 уже в наличии.', '["https://images.pexels.com/photos/12956080/pexels-photo-12956080.jpeg?auto=compress&cs=tinysrgb&h=650&w=940"]'::jsonb, true, 150)
) AS v(id, company_id, title, content, media_urls, is_pinned, views)
ON CONFLICT (id) DO NOTHING;