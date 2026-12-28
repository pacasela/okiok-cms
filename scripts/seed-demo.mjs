#!/usr/bin/env node
/**
 * Демо-данные OkiOk для скриншотов и баннеров RuStore.
 *
 *   node scripts/seed-demo.mjs          # заполнить (старые демо-данные пересоздаются)
 *   node scripts/seed-demo.mjs --clean  # удалить демо-данные и загруженные файлы
 *
 * Все записи помечены: пользователи `@demo.invalid`, магазины и объявления
 * `demo-*`. Скрипт читает `demo-media.json` (карта ключ → имя файла в
 * server/uploads) из корня проекта.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import pool from '../server/db.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'demo-media.json'), 'utf8'));
const uploadsDir = path.join(root, 'server', 'uploads');
const CLEAN_ONLY = process.argv.includes('--clean');
const media = (key) => (manifest[key] ? `/uploads/${manifest[key]}` : '');

/**
 * Шопсы — только видео (сервер отклоняет картинки, HTML и аудио).
 * Файлы `test-video-1..7.mp4` лежат в server/uploads и не входят в
 * demo-media.json: это короткие публичные тестовые ролики.
 */
const TEST_VIDEOS = [1, 2, 3, 4, 5, 6, 7].map((n) => `/uploads/test-video-${n}.mp4`);
const testVideo = (i) => TEST_VIDEOS[i % TEST_VIDEOS.length];

const DAY = 24 * 60 * 60 * 1000;
const inDays = (n) => new Date(Date.now() + n * DAY);
const agoHours = (n) => new Date(Date.now() - n * 60 * 60 * 1000);

async function cleanup(client) {
  const ids = (rows) => rows.map((r) => r.id);
  const { rows: userRows } = await client.query("SELECT id FROM profiles WHERE email LIKE '%@demo.invalid'");
  const userIds = ids(userRows);
  const { rows: companyRows } = await client.query(
    'SELECT id FROM companies WHERE user_id = ANY($1::uuid[]) OR slug LIKE $2',
    [userIds, 'demo-%']
  );
  const companyIds = ids(companyRows);
  const { rows: listingRows } = await client.query(
    'SELECT id FROM listings WHERE user_id = ANY($1::uuid[]) OR company_id = ANY($2::uuid[]) OR slug LIKE $3',
    [userIds, companyIds, 'demo-%']
  );
  const listingIds = ids(listingRows);
  const { rows: convRows } = await client.query(
    'SELECT id FROM conversations WHERE buyer_id = ANY($1::uuid[]) OR seller_id = ANY($1::uuid[])',
    [userIds]
  );
  const convIds = ids(convRows);

  if (userIds.length) {
    await client.query('DELETE FROM rating_aggregates WHERE target_id = ANY($1::uuid[])', [userIds]);
  }
  if (companyIds.length) {
    await client.query("DELETE FROM rating_aggregates WHERE target_type = 'company' AND target_id = ANY($1::uuid[])", [companyIds]);
  }
  if (listingIds.length) {
    await client.query("DELETE FROM rating_aggregates WHERE target_type = 'listing' AND target_id = ANY($1::uuid[])", [listingIds]);
  }
  if (userIds.length || companyIds.length || listingIds.length) {
    await client.query(
      `DELETE FROM reviews
        WHERE reviewer_id = ANY($1::uuid[]) OR company_id = ANY($2::uuid[]) OR listing_id = ANY($3::uuid[])`,
      [userIds, companyIds, listingIds]
    );
  }
  if (userIds.length) {
    await client.query(
      `DELETE FROM order_transactions
        WHERE reference LIKE 'demo:%' OR from_user_id = ANY($1::uuid[]) OR to_user_id = ANY($1::uuid[])`,
      [userIds]
    );
  } else {
    await client.query("DELETE FROM order_transactions WHERE reference LIKE 'demo:%'");
  }
  if (convIds.length) {
    await client.query('DELETE FROM conversations WHERE id = ANY($1::uuid[])', [convIds]);
  }
  if (userIds.length) {
    await client.query('DELETE FROM profiles WHERE id = ANY($1::uuid[])', [userIds]);
  }
  // Остатки по маркерам (на случай, если владелец был другим).
  await client.query("DELETE FROM listings WHERE slug LIKE 'demo-%'");
  await client.query("DELETE FROM companies WHERE slug LIKE 'demo-%'");

  return { users: userIds.length, companies: companyIds.length, listings: listingIds.length, conversations: convIds.length };
}

function deleteDemoFiles() {
  let removed = 0;
  for (const name of Object.values(manifest)) {
    const file = path.join(uploadsDir, name);
    try {
      fs.rmSync(file, { force: true });
      removed += 1;
    } catch { /* файла уже нет */ }
  }
  return removed;
}

function pickCategory(categories, words) {
  for (const word of words) {
    const lower = word.toLowerCase();
    const found = categories.find((c) => String(c.name).toLowerCase().includes(lower));
    if (found) return found.id;
  }
  return categories[0]?.id ?? null;
}

async function seed(client) {
  const password = crypto.randomBytes(9).toString('base64url');
  const passwordHash = await bcrypt.hash(password, 10);

  const usersData = [
    {
      key: 'anna', email: 'anna@demo.invalid', name: 'Анна Смирнова', role: 'business',
      businessName: 'Мастерская уюта', avatar: media('anna_avatar'), city: 'Москва',
      phone: '+7 900 000-00-01', balance: 14011, about: 'Мебель и декор ручной работы',
    },
    {
      key: 'ivan', email: 'ivan@demo.invalid', name: 'Иван Петров', role: 'business',
      businessName: 'ТехноМир', avatar: media('ivan_avatar'), city: 'Москва',
      phone: '+7 900 000-00-02', balance: 3400, about: 'Электроника и гаджеты',
    },
    {
      key: 'maria', email: 'maria@demo.invalid', name: 'Мария Козлова', role: 'user',
      businessName: '', avatar: media('maria_avatar'), city: 'Санкт-Петербург',
      phone: '+7 900 000-00-03', balance: 7800, about: '',
    },
    { key: 'u4', email: 'olga@demo.invalid', name: 'Ольга Кузнецова', role: 'business', businessName: 'Уютный дом', avatar: media('u4_avatar'), city: 'Санкт-Петербург', phone: '+7 900 000-00-04', balance: 2100, about: 'Товары для дома' },
    { key: 'u5', email: 'dmitry@demo.invalid', name: 'Дмитрий Соколов', role: 'business', businessName: 'СпортЛайн', avatar: media('u5_avatar'), city: 'Москва', phone: '+7 900 000-00-05', balance: 900, about: 'Спорт и отдых' },
    { key: 'u6', email: 'elena@demo.invalid', name: 'Елена Морозова', role: 'business', businessName: 'АвтоДеталь', avatar: media('u6_avatar'), city: 'Казань', phone: '+7 900 000-00-06', balance: 5600, about: 'Автозапчасти' },
    { key: 'u7', email: 'sergey@demo.invalid', name: 'Сергей Волков', role: 'business', businessName: 'Книжный мир', avatar: media('u7_avatar'), city: 'Екатеринбург', phone: '+7 900 000-00-07', balance: 3200, about: 'Книги и канцтовары' },
    { key: 'u8', email: 'kate@demo.invalid', name: 'Екатерина Лебедева', role: 'business', businessName: 'Зоомагазин «Лапа»', avatar: media('u8_avatar'), city: 'Новосибирск', phone: '+7 900 000-00-08', balance: 4100, about: 'Всё для животных' },
    { key: 'u9', email: 'alexey@demo.invalid', name: 'Алексей Новиков', role: 'business', businessName: 'Цветы и подарки', avatar: media('u9_avatar'), city: 'Москва', phone: '+7 900 000-00-09', balance: 1800, about: 'Цветы и подарки' },
    { key: 'u10', email: 'nataly@demo.invalid', name: 'Наталья Орлова', role: 'user', businessName: '', avatar: media('u10_avatar'), city: 'Казань', phone: '+7 900 000-00-10', balance: 2600, about: '' },
  ];

  const users = {};
  for (const u of usersData) {
    const { rows } = await client.query(
      `INSERT INTO profiles
         (email, password_hash, name, phone, role, business_name, business_logo,
          business_description, email_verified, email_verified_at, avatar, balance)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true,now(),$9,$10) RETURNING *`,
      [u.email, passwordHash, u.name, u.phone, u.role, u.businessName, u.avatar, u.about, u.avatar, u.balance]
    );
    // city не хранится в profiles (только у компании) — держим в объекте для демо-историй.
    users[u.key] = { ...rows[0], city: u.city };
  }

  const companiesData = [
    {
      key: 'uyut', owner: 'anna', name: 'Мастерская уюта', slug: 'demo-masterskaya-uyuta',
      logo: media('uyut_logo'), cover: media('uyut_cover'), city: 'Москва',
      description: 'Мебель и предметы интерьера ручной работы: диваны, кресла, столы из массива. Делаем уютно.',
      phone: '+7 900 000-00-01', email: 'uyut@demo.invalid', website: 'uyut.example',
      address: 'Москва, ул. Мастеровая, 12',
    },
    {
      key: 'tech', owner: 'ivan', name: 'ТехноМир', slug: 'demo-tehnomir',
      logo: media('tech_logo'), cover: media('tech_cover'), city: 'Москва',
      description: 'Смартфоны, ноутбуки, аудио и аксессуары. Проверенная техника с гарантией.',
      phone: '+7 900 000-00-02', email: 'tech@demo.invalid', website: 'tech.example',
      address: 'Москва, Ленинский пр-т, 45',
    },
    { key: 'dom', owner: 'u4', name: 'Уютный дом', slug: 'demo-uyutny-dom', logo: media('co3_logo'), cover: media('co3_cover'), city: 'Санкт-Петербург', description: 'Товары для дома, текстиль и посуда.', phone: '+7 900 000-00-04', email: 'dom@demo.invalid', website: 'dom.example', address: 'Санкт-Петербург, Невский пр-т, 10' },
    { key: 'sport', owner: 'u5', name: 'СпортЛайн', slug: 'demo-sportline', logo: media('co4_logo'), cover: media('co4_cover'), city: 'Москва', description: 'Спорттовары, велосипеды и тренажёры.', phone: '+7 900 000-00-05', email: 'sport@demo.invalid', website: 'sport.example', address: 'Москва, ул. Спортивная, 5' },
    { key: 'auto', owner: 'u6', name: 'АвтоДеталь', slug: 'demo-avtodetal', logo: media('co5_logo'), cover: media('co5_cover'), city: 'Казань', description: 'Запчасти и аксессуары для автомобилей.', phone: '+7 900 000-00-06', email: 'auto@demo.invalid', website: 'auto.example', address: 'Казань, ул. Гаражи, 12' },
    { key: 'book', owner: 'u7', name: 'Книжный мир', slug: 'demo-knizhny-mir', logo: media('co6_logo'), cover: media('co6_cover'), city: 'Екатеринбург', description: 'Книги, учебники и канцтовары.', phone: '+7 900 000-00-07', email: 'book@demo.invalid', website: 'book.example', address: 'Екатеринбург, ул. Ленина, 8' },
    { key: 'pet', owner: 'u8', name: 'Зоомагазин «Лапа»', slug: 'demo-zoomagazin-lapa', logo: media('co7_logo'), cover: media('co7_cover'), city: 'Новосибирск', description: 'Корма, аксессуары и всё для питомцев.', phone: '+7 900 000-00-08', email: 'pet@demo.invalid', website: 'pet.example', address: 'Новосибирск, ул. Зоологическая, 3' },
    { key: 'flower', owner: 'u9', name: 'Цветы и подарки', slug: 'demo-tsvety-podarki', logo: media('co8_logo'), cover: media('co8_cover'), city: 'Москва', description: 'Букеты, композиции и подарки.', phone: '+7 900 000-00-09', email: 'flower@demo.invalid', website: 'flower.example', address: 'Москва, ул. Цветочная, 7' },
  ];

  const companies = {};
  for (const co of companiesData) {
    const { rows } = await client.query(
      `INSERT INTO companies
         (user_id, name, slug, logo, cover_image, description, phone, email, website,
          address, city, region, status, is_active, verification_status, is_verified,
          working_hours, social_links)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'Москва','active',true,'approved',true,
               $12::jsonb,$13::jsonb) RETURNING *`,
      [
        users[co.owner].id, co.name, co.slug, co.logo, co.cover, co.description, co.phone, co.email,
        co.website, co.address, co.city,
        JSON.stringify({ 'Пн–Пт': '10:00–20:00', Сб: '11:00–18:00', Вс: 'выходной' }),
        JSON.stringify([{ type: 'telegram', url: 'https://t.me/example' }]),
      ]
    );
    companies[co.key] = rows[0];
  }

  const { rows: categories } = await client.query(
    'SELECT id, name, slug FROM categories WHERE is_active = true ORDER BY sort_order'
  );

  const listingsData = [
    { key: 'l1', title: 'Диван-кровать «Осло», велюр', slug: 'demo-divan-oslo', price: 42900, old: 54900, words: ['Диваны', 'Мягкая мебель', 'Мебель'], owner: 'anna', company: 'uyut', city: 'Москва', condition: 'new', images: ['l1a', 'l1b'], featured: true, highlighted: true, views: 842, description: 'Удобный диван-кровать с механизмом еврокнижка. Велюр, каркас из массива, спальное место 200×140 см. В отличном состоянии, без пятен и запаха.' },
    { key: 'l2', title: 'Кресло-качалка из массива дуба', slug: 'demo-kreslo-kachalka', price: 18500, words: ['Кресла', 'Мягкая мебель', 'Мебель'], owner: 'anna', company: 'uyut', city: 'Москва', condition: 'new', images: ['l2a', 'l2b'], urgent: true, views: 356, description: 'Ручная работа: шлифованный дуб, натуральное масло, тканевая подушка. Выдерживает до 120 кг.' },
    { key: 'l3', title: 'Журнальный столик, дуб и стекло', slug: 'demo-stolik-dub', price: 7900, words: ['Столы', 'Мебель'], owner: 'anna', company: 'uyut', city: 'Москва', condition: 'new', images: ['l3a'], views: 190, description: 'Компактный столик 80×50×45 см. Столешница из закалённого стекла, основание — массив дуба.' },
    { key: 'l4', title: 'iPhone 15 Pro 256 ГБ, титан', slug: 'demo-iphone-15-pro', price: 74900, old: 89900, words: ['Смартфоны', 'Телефоны', 'Электроника'], owner: 'ivan', company: 'tech', city: 'Москва', condition: 'used', images: ['l4a', 'l4b'], featured: true, highlighted: true, views: 1204, description: 'Аккумулятор 87%, комплект: коробка, кабель. Без сколов, экран без царапин. Гарантия магазина 4 месяца.' },
    { key: 'l5', title: 'Ноутбук MacBook Air 13 M3, 8/256', slug: 'demo-macbook-air', price: 89000, words: ['Ноутбуки', 'Компьютеры', 'Электроника'], owner: 'ivan', company: 'tech', city: 'Москва', condition: 'used', images: ['l5a'], urgent: true, views: 673, description: 'Циклов зарядки 41, корпус без вмятин, клавиатура и экран в идеале. Зарядка и коробка в комплекте.' },
    { key: 'l6', title: 'Sony WH-1000XM5, наушники', slug: 'demo-sony-xm5', price: 24900, words: ['Аудио', 'Наушники', 'Электроника'], owner: 'ivan', company: 'tech', city: 'Москва', condition: 'used', images: ['l6a'], views: 288, description: 'Лучшее шумоподавление в классе. Амбушюры целые, кейс в комплекте.' },
    { key: 'l7', title: 'Toyota Camry 2.5, 2021, 68 000 км', slug: 'demo-toyota-camry', price: 2450000, words: ['Автомобили', 'Легковые'], owner: 'ivan', company: null, city: 'Москва', condition: 'used', images: ['l7a', 'l7b'], featured: true, views: 1920, description: 'Один владелец, сервис по регламенту, без ДТП. Полный комплект документов, зимняя резина в подарок.' },
    { key: 'l8', title: 'Велосипед Gravel, размер M', slug: 'demo-velosiped-gravel', price: 56000, words: ['Велосипеды', 'Спорт'], owner: 'maria', company: null, city: 'Санкт-Петербург', condition: 'used', images: ['l8a'], highlighted: true, views: 412, description: 'Алюминиевая рама, гравийные покрышки, гидравлические тормоза. Пробег около 600 км.' },
    { key: 'l9', title: 'Котята мейн-кун, 2 месяца', slug: 'demo-kotyata-meyn-kun', price: 15000, words: ['Животные', 'Кошки'], owner: 'anna', company: null, city: 'Москва', condition: '', images: ['l9a'], urgent: true, views: 967, description: 'Мальчик и девочка, прививки по возрасту, лоток знают. Отдаём в ответственные руки после знакомства.' },
    { key: 'l10', title: '2-комн. квартира 64 м², ЖК «Парк»', slug: 'demo-kvartira-64', price: 12500000, words: ['Квартиры', 'Недвижимость'], owner: 'ivan', company: null, city: 'Москва', condition: '', images: ['l10a'], featured: true, views: 1388, description: 'Свободная продажа, 7/18 этаж, панорамные окна, дизайнерский ремонт. Квартира без обременений.' },
    { key: 'l11', title: 'Гитара Fender Stratocaster', slug: 'demo-fender-strat', price: 68000, words: ['Музыкальные', 'Гитары'], owner: 'maria', company: null, city: 'Санкт-Петербург', condition: 'used', images: ['l11a'], views: 233, description: 'Японская сборка, звукосниматели без шума, чехол в комплекте. Идеально для репетиций и студии.' },
    { key: 'l12', title: 'Электросамокат Kugoo, 48V', slug: 'demo-kugoo-scooter', price: 21000, words: ['Самокаты', 'Спорт'], owner: 'anna', company: null, city: 'Москва', condition: 'used', images: ['l12a'], highlighted: true, views: 521, description: 'Запас хода около 35 км, новые покрышки, зарядное устройство в комплекте.' },
  ];

  // Массовые объявления: нужны для проверки пагинации, бесконечной прокрутки
  // и разных состояний карточек (VIP/выделено/срочно/магазин/частное).
  const bulkTemplates = [
    { title: 'Смартфон Samsung Galaxy S23, 256 ГБ', price: 54900, words: ['Смартфоны', 'Телефоны', 'Электроника'], condition: 'used', company: 'tech' },
    { title: 'Пылесос Dyson V12 Detect', price: 38900, words: ['Пылесосы', 'Бытовая техника'], condition: 'used' },
    { title: 'Кроссовки Nike Air Max 90, 42', price: 8900, words: ['Кроссовки', 'Обувь'], condition: 'new' },
    { title: 'Кофемашина De Longhi Magnifica', price: 45900, words: ['Кофеварки', 'Кухонная техника'], condition: 'used', company: 'tech' },
    { title: 'Шкаф-купе из массива, 2 м', price: 27900, words: ['Шкафы', 'Мебель'], condition: 'new', company: 'uyut' },
    { title: 'Горный велосипед Trek Marlin 6', price: 62000, words: ['Велосипеды', 'Спорт'], condition: 'used', company: 'sport' },
    { title: 'Тормозные колодки Brembo', price: 5400, words: ['Запчасти', 'Автомобили'], condition: 'new', company: 'auto' },
    { title: 'Книга «Мастер и Маргарита», подарочная', price: 3200, words: ['Книги', 'Хобби'], condition: 'new', company: 'book' },
    { title: 'Корм для кошек Royal Canin, 4 кг', price: 3900, words: ['Товары для животных', 'Животные'], condition: 'new', company: 'pet' },
    { title: 'Букет пионов, 15 шт.', price: 4500, words: ['Цветы', 'Дом и сад'], condition: 'new', company: 'flower' },
    { title: 'Наушники AirPods Pro 2', price: 18900, words: ['Наушники', 'Аудио'], condition: 'used', company: 'tech' },
    { title: 'Кресло офисное эргономичное', price: 12400, words: ['Кресла', 'Мебель'], condition: 'used', company: 'uyut' },
    { title: 'Детская коляска Yoyo Babyzen', price: 21500, words: ['Коляски', 'Детские товары'], condition: 'used' },
    { title: 'Гитара Yamaha F310', price: 11500, words: ['Гитары', 'Музыкальные инструменты'], condition: 'used' },
    { title: 'Мотоцикл Honda CB400', price: 320000, words: ['Мотоциклы', 'Автомобили'], condition: 'used' },
    { title: 'Стол компьютерный, дуб', price: 8700, words: ['Столы', 'Мебель'], condition: 'new', company: 'uyut' },
  ];
  for (let i = 0; i < 48; i += 1) {
    const t = bulkTemplates[i % bulkTemplates.length];
    const round = Math.floor(i / bulkTemplates.length);
    const companyKey = t.company ?? null;
    const companyData = companyKey ? companiesData.find((co) => co.key === companyKey) : null;
    const ownerKey = companyData ? companyData.owner : usersData[i % usersData.length].key;
    listingsData.push({
      key: `x${i + 1}`,
      title: round === 0 ? t.title : `${t.title} · ${round + 1}`,
      slug: `demo-extra-${i + 1}`,
      price: t.price + (i % 5) * 500,
      words: t.words,
      owner: ownerKey,
      company: companyKey,
      city: usersData[i % usersData.length].city,
      condition: t.condition ?? '',
      images: [`l${13 + (i % 12)}a`],
      featured: i % 11 === 0,
      highlighted: i % 7 === 0,
      urgent: i % 9 === 0,
      views: 20 + ((i * 37) % 900),
      description: `${t.title}. Демонстрационное объявление: ${t.words.join(', ').toLowerCase()}. Состояние и комплектация уточняются у продавца.`,
    });
  }

  const listings = {};
  let idx = 0;
  for (const item of listingsData) {
    const owner = users[item.owner];
    const company = item.company ? companies[item.company] : null;
    const images = item.images.map(media).filter(Boolean);
    const created = agoHours(idx * 3 + 1);
    const { rows } = await client.query(
      `INSERT INTO listings
         (title, slug, description, price, old_price, category_id, city, district,
          images, status, user_id, phone, hide_phone, views_count, condition,
          is_featured, featured_until, is_highlighted, highlighted_until,
          is_urgent, urgent_until, company_id, promoted_until, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,'active',$10,$11,$12,$13,$14,
               $15,$16,$17,$18,$19,$20,$21,$22,$23,$23)
       RETURNING *`,
      [
        item.title, item.slug, item.description, item.price,
        item.old && item.old > item.price ? item.old : null,
        pickCategory(categories, item.words), item.city, idx % 4 === 0 ? 'Центральный' : '',
        JSON.stringify(images), owner.id, owner.phone, idx === 3, item.views,
        item.condition,
        !!item.featured, item.featured ? inDays(30) : null,
        !!item.highlighted, item.highlighted ? inDays(7) : null,
        !!item.urgent, item.urgent ? inDays(3) : null,
        company?.id ?? null, item.highlighted || item.urgent ? inDays(7) : null,
        created,
      ]
    );
    listings[item.key] = rows[0];
    idx += 1;
  }

  // История изменений для первого объявления.
  await client.query(
    `INSERT INTO listing_changes (listing_id, actor_id, action, old_value, new_value, created_at)
     VALUES ($1,$2,'price',$3::jsonb,$4::jsonb, now() - interval '2 days'),
            ($1,$2,'status',$5::jsonb,$6::jsonb, now() - interval '1 day')`,
    [
      listings.l1.id, users.anna.id,
      JSON.stringify({ price: 54900 }), JSON.stringify({ price: 42900 }),
      JSON.stringify({ status: 'pending' }), JSON.stringify({ status: 'active' }),
    ]
  );

  // История магазинов и пользователей. Шопс — только видео, поэтому
  // вместо демо-картинок подставляем короткие тестовые ролики.
  const companyStories = [
    { company: 'uyut', caption: 'Осенняя коллекция мебели', listing: 'l1' },
    { company: 'uyut', caption: 'Кресло из дуба — ручная работа', listing: 'l2' },
    { company: 'uyut', caption: 'Скидка 20% до конца недели', listing: null },
    { company: 'tech', caption: 'iPhone 15 Pro уже в наличии', listing: 'l4' },
  ];
  companyStories.forEach((st, i) => { st.video = testVideo(i); });
  for (const st of companyStories) {
    await client.query(
      `INSERT INTO company_stories
         (company_id, media_url, media_type, caption, expires_at, is_active, views, listing_id, author_id, city)
       VALUES ($1,$2,'video',$3, now() + interval '24 hours', true, $4, $5, $6, $7)`,
      [
        companies[st.company].id, st.video, st.caption, 40 + Math.floor(Math.random() * 300),
        st.listing ? listings[st.listing].id : null, companies[st.company].user_id, companies[st.company].city,
      ]
    );
  }
  const annaStories = ['Собираю уютный уголок дома', 'Новые поступления в мастерской'];
  for (let i = 0; i < annaStories.length; i += 1) {
    await client.query(
      `INSERT INTO user_stories (user_id, media_url, media_type, caption, expires_at, is_active, views, city)
       VALUES ($1,$2,'video',$3, now() + interval '24 hours', true, $4, $5)`,
      [users.anna.id, testVideo(i + 4), annaStories[i], 30 + Math.floor(Math.random() * 150), users.anna.city]
    );
  }

  // Ещё шопсы: лента должна прокручиваться больше одной страницы.
  const storyCaptions = ['Новое поступление', 'Скидка недели', 'Закулисье магазина', 'Отвечаем на вопросы', 'Хит продаж', 'Собираем заказ'];
  let storyIdx = 0;
  for (const co of Object.values(companies)) {
    for (let k = 0; k < 2; k += 1) {
      await client.query(
        `INSERT INTO company_stories
           (company_id, media_url, media_type, caption, expires_at, is_active, views, author_id, city)
         VALUES ($1,$2,'video',$3, now() + interval '24 hours', true, $4, $5, $6)`,
        [
          co.id, testVideo(storyIdx),
          storyCaptions[storyIdx % storyCaptions.length],
          20 + ((storyIdx * 31) % 400), co.user_id, co.city,
        ]
      );
      storyIdx += 1;
    }
  }
  for (const u of usersData) {
    await client.query(
      `INSERT INTO user_stories (user_id, media_url, media_type, caption, expires_at, is_active, views, city)
       VALUES ($1,$2,'video',$3, now() + interval '24 hours', true, $4, $5)`,
      [
        users[u.key].id, testVideo(storyIdx),
        storyCaptions[storyIdx % storyCaptions.length],
        10 + ((storyIdx * 17) % 200), u.city,
      ]
    );
    storyIdx += 1;
  }

  // Отзывы на магазины, товары и пользователя.
  const reviewsData = [
    { reviewer: 'maria', company: 'uyut', rating: 5, title: 'Очень уютные вещи', comment: 'Заказывала диван и кресло. Качество отличное, доставили аккуратно и быстро.' },
    { reviewer: 'ivan', company: 'uyut', rating: 4, title: 'Хорошая мастерская', comment: 'Красивая мебель, немного дольше ждал изготовление.' },
    { reviewer: 'anna', company: 'tech', rating: 5, title: 'Техника как новая', comment: 'iPhone полностью соответствует описанию, проверили при мне.' },
    { reviewer: 'maria', company: 'tech', rating: 5, title: 'Быстро ответили', comment: 'Помогли выбрать наушники, всё честно рассказали.' },
    { reviewer: 'maria', listing: 'l1', rating: 5, title: 'Диван супер', comment: 'Очень удобный, цвет как на фото.' },
    { reviewer: 'ivan', listing: 'l4', rating: 5, title: 'Телефон в порядке', comment: 'Аккумулятор действительно 87%, всё честно.' },
    { reviewer: 'maria', targetUser: 'anna', rating: 5, title: 'Приятный продавец', comment: 'Всё показала, ответила на вопросы.' },
  ];
  for (const rv of reviewsData) {
    const companyId = rv.company ? companies[rv.company].id : null;
    const listingId = rv.listing ? listings[rv.listing].id : null;
    const targetUserId = rv.targetUser ? users[rv.targetUser].id : null;
    // target_type/target_id в reviews — generated columns, их не вставляем.
    await client.query(
      `INSERT INTO reviews
         (reviewer_id, company_id, listing_id, target_user_id, rating, comment, title,
          status, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'visible', now() - interval '5 days')`,
      [users[rv.reviewer].id, companyId, listingId, targetUserId, rv.rating, rv.comment, rv.title]
    );
  }

  // Массовые отзывы: списки отзывов и рейтинги тоже должны прокручиваться.
  const reviewerKeys = usersData.map((u) => u.key);
  let reviewIdx = 0;
  for (const co of Object.values(companies)) {
    for (let k = 0; k < 3; k += 1) {
      const reviewer = users[reviewerKeys[(reviewIdx + k) % reviewerKeys.length]];
      if (reviewer.id === co.user_id) continue;
      const rating = 4 + ((reviewIdx + k) % 2);
      await client.query(
        `INSERT INTO reviews (reviewer_id, company_id, rating, comment, title, status, created_at)
         VALUES ($1,$2,$3,$4,$5,'visible', now() - ($6 || ' days')::interval)
         ON CONFLICT DO NOTHING`,
        [
          reviewer.id, co.id, rating,
          `Отзыв о магазине: ${['всё понравилось', 'быстрая доставка', 'хорошее качество', 'адекватные цены'][k % 4]}.`,
          'Демо-отзыв', String(2 + (reviewIdx % 10)),
        ]
      );
    }
    reviewIdx += 1;
  }
  for (const [i, l] of Object.values(listings).entries()) {
    if (i % 5 !== 0) continue;
    const reviewer = users[reviewerKeys[(i + 1) % reviewerKeys.length]];
    if (reviewer.id === l.user_id) continue;
    await client.query(
      `INSERT INTO reviews (reviewer_id, listing_id, rating, comment, title, status, created_at)
       VALUES ($1,$2,$3,$4,$5,'visible', now() - interval '3 days')
       ON CONFLICT DO NOTHING`,
      [
        reviewer.id, l.id, 4 + (i % 2),
        'Товар соответствует описанию, продавец отвечает быстро.', 'Демо-отзыв на товар',
      ]
    );
  }

  // Агрегаты рейтинга.
  for (const [type, column] of [['company', 'company_id'], ['listing', 'listing_id'], ['user', 'target_user_id']]) {
    await client.query(
      `INSERT INTO rating_aggregates
         (target_type, target_id, average, count, dist_1, dist_2, dist_3, dist_4, dist_5, updated_at)
       SELECT $1, ${column}, ROUND(AVG(rating)::numeric, 2), COUNT(*)::int,
              COUNT(*) FILTER (WHERE rating = 1)::int, COUNT(*) FILTER (WHERE rating = 2)::int,
              COUNT(*) FILTER (WHERE rating = 3)::int, COUNT(*) FILTER (WHERE rating = 4)::int,
              COUNT(*) FILTER (WHERE rating = 5)::int, now()
         FROM reviews WHERE ${column} IS NOT NULL AND status = 'visible'
        GROUP BY ${column}
       ON CONFLICT (target_type, target_id) DO UPDATE SET
         average = EXCLUDED.average, count = EXCLUDED.count,
         dist_1 = EXCLUDED.dist_1, dist_2 = EXCLUDED.dist_2, dist_3 = EXCLUDED.dist_3,
         dist_4 = EXCLUDED.dist_4, dist_5 = EXCLUDED.dist_5, updated_at = now()`,
      [type]
    );
  }
  await client.query(
    `UPDATE companies c SET
       rating = COALESCE((SELECT ROUND(AVG(r.rating)::numeric, 2) FROM reviews r WHERE r.company_id = c.id AND r.status = 'visible'), 0),
       reviews_count = (SELECT COUNT(*)::int FROM reviews r WHERE r.company_id = c.id AND r.status = 'visible')
     WHERE c.id = ANY($1::uuid[])`,
    [Object.values(companies).map((c) => c.id)]
  );

  // Диалоги и сообщения.
  const chatScripts = [
    {
      listing: 'l1', buyer: 'maria', seller: 'anna',
      messages: [
        ['maria', 'Здравствуйте! Диван ещё в наличии?', 180],
        ['anna', 'Здравствуйте! Да, в наличии, цвет как на фото.', 176],
        ['maria', 'Можно посмотреть завтра?', 170],
        ['anna', 'Конечно, приходите с 10 до 19.', 165],
        ['maria', 'Отлично, тогда договорились 👍', 160],
      ],
    },
    {
      listing: 'l4', buyer: 'anna', seller: 'ivan',
      messages: [
        ['anna', 'Аккумулятор какой?', 120],
        ['ivan', '87%, комплект полный.', 115],
        ['anna', 'Гарантия есть?', 110],
        ['ivan', 'Да, ещё 4 месяца от магазина.', 105],
      ],
    },
  ];
  for (const chat of chatScripts) {
    const { rows } = await client.query(
      `INSERT INTO conversations (listing_id, buyer_id, seller_id, conversation_type)
       VALUES ($1,$2,$3,'personal') RETURNING *`,
      [listings[chat.listing].id, users[chat.buyer].id, users[chat.seller].id]
    );
    const conv = rows[0];
    for (const [who, body, minutesAgo] of chat.messages) {
      await client.query(
        `INSERT INTO messages (conversation_id, sender_id, sender_type, body, read_at, created_at)
         VALUES ($1,$2,'user',$3,$4, now() - ($5 || ' minutes')::interval)`,
        [conv.id, users[who].id, body, minutesAgo > 120 ? new Date() : null, String(minutesAgo)]
      );
    }
  }

  // Ещё диалоги: список сообщений и прокрутка.
  const chatListingKeys = Object.keys(listings).slice(0, 8);
  for (let i = 0; i < chatListingKeys.length; i += 1) {
    const l = listings[chatListingKeys[i]];
    const candidates = usersData.filter((u) => users[u.key].id !== l.user_id);
    if (!candidates.length) continue;
    const buyer = users[candidates[i % candidates.length].key];
    const { rows } = await client.query(
      `INSERT INTO conversations (listing_id, buyer_id, seller_id, conversation_type)
       VALUES ($1,$2,$3,'personal')
       ON CONFLICT (listing_id, buyer_id) DO NOTHING
       RETURNING *`,
      [l.id, buyer.id, l.user_id]
    );
    const conv = rows[0];
    if (!conv) continue;
    const script = [
      ['Здравствуйте! Ещё актуально?', 60],
      ['Да, актуально.', 55],
      ['Можно посмотреть сегодня?', 50],
      ['Конечно, напишите во сколько удобно.', 45],
    ];
    for (let k = 0; k < script.length; k += 1) {
      const senderId = k % 2 === 0 ? buyer.id : l.user_id;
      await client.query(
        `INSERT INTO messages (conversation_id, sender_id, sender_type, body, created_at)
         VALUES ($1,$2,'user',$3, now() - ($4 || ' minutes')::interval)`,
        [conv.id, senderId, script[k][0], String(script[k][1])]
      );
    }
  }

  // Избранное.
  for (const [owner, listingKey] of [
    ['anna', 'l4'], ['anna', 'l7'], ['anna', 'l10'], ['anna', 'l1'],
    ['maria', 'l1'], ['maria', 'l9'],
  ]) {
    await client.query(
      'INSERT INTO favorites (user_id, listing_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
      [users[owner].id, listings[listingKey].id]
    );
  }

  const extraFavKeys = Object.keys(listings).slice(12, 24);
  for (let i = 0; i < extraFavKeys.length; i += 1) {
    await client.query(
      'INSERT INTO favorites (user_id, listing_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
      [i % 2 === 0 ? users.anna.id : users.maria.id, listings[extraFavKeys[i]].id]
    );
  }

  // Уведомления.
  const notifications = [
    ['message', 'Новое сообщение', 'Мария: «Можно посмотреть завтра?»', '/messages', false],
    ['review', 'Получен отзыв', 'Новый отзыв (5/5): «Диван супер»', '/product/demo-divan-oslo', false],
    ['moderation', 'Объявление одобрено', 'Диван-кровать «Осло» опубликован', '/product/demo-divan-oslo', true],
    ['payment', 'Платёж получен', 'Кошелёк пополнен на 5 000 ₽', '/wallet', true],
    ['promo', 'Скидка на продвижение', '−20% на выделение цветом до конца недели', '/pricing', false],
    ['message', 'Новое сообщение', 'Дмитрий: «Можно посмотреть сегодня?»', '/messages', false],
    ['review', 'Новый отзыв на магазин', 'Отзыв (5/5): «Быстрая доставка»', '/company/demo-masterskaya-uyuta', true],
    ['moderation', 'Объявление на проверке', 'Проверка занимает до 24 часов', '/dashboard', false],
    ['payment', 'Оплата услуги', 'Списано 790 ₽ за «Выделение цветом»', '/wallet', true],
    ['support', 'Ответ поддержки', 'Ваш вопрос принят в работу', '/support', false],
  ];
  for (const [type, title, message, link, read] of notifications) {
    await client.query(
      `INSERT INTO notifications (user_id, type, title, message, link, read, created_at)
       VALUES ($1,$2,$3,$4,$5,$6, now() - interval '2 hours')`,
      [users.anna.id, type, title, message, link, read]
    );
  }

  // Подписки на поиск.
  const savedSearches = [
    ['Диваны в Москве', { q: 'диван', city: 'Москва' }],
    ['iPhone до 80 000 ₽', { q: 'iphone', priceMax: 80000 }],
    ['Недвижимость в Москве', { q: 'квартира', city: 'Москва', priceMin: 5000000 }],
    ['Велосипеды до 70 000 ₽', { q: 'велосипед', priceMax: 70000 }],
    ['Запчасти в Казани', { q: 'запчасти', city: 'Казань' }],
  ];
  for (const [title, params] of savedSearches) {
    await client.query(
      'INSERT INTO saved_searches (user_id, title, params, notify) VALUES ($1,$2,$3::jsonb,true)',
      [users.anna.id, title, JSON.stringify(params)]
    );
  }

  // Кошелёк.
  const payments = [
    [10000, 'topup', 'Пополнение кошелька', 10],
    [5000, 'topup', 'Пополнение кошелька', 6],
    [790, 'service', 'Выделение цветом', 3],
    [199, 'service', 'VIP-объявление', 2],
  ];
  for (const [amount, type, description, daysAgo] of payments) {
    await client.query(
      `INSERT INTO payment_transactions (user_id, amount, status, type, description, paid_at)
       VALUES ($1,$2,'paid',$3,$4, now() - ($5 || ' days')::interval)`,
      [users.anna.id, amount, type, description, String(daysAgo)]
    );
  }
  const ledger = [
    ['topup', 10000, null, 'anna', 'demo:topup-1', 'Демо-пополнение'],
    ['topup', 5000, null, 'anna', 'demo:topup-2', 'Демо-пополнение'],
    ['withdrawal', 790, 'anna', null, 'demo:service-highlight', 'Выделение цветом'],
    ['withdrawal', 199, 'anna', null, 'demo:service-vip', 'VIP-объявление'],
  ];
  for (const [type, amount, from, to, reference, comment] of ledger) {
    await client.query(
      `INSERT INTO order_transactions (order_id, type, amount, from_user_id, to_user_id, status, reference, comment)
       VALUES (NULL,$1,$2,$3,$4,'completed',$5,$6)`,
      [type, amount, from ? users[from].id : null, to ? users[to].id : null, reference, comment]
    );
  }

  return { password, users, companies, listings };
}

async function main() {
  const client = await pool.connect();
  let filesToDelete = false;
  try {
    await client.query('BEGIN');
    const cleaned = await cleanup(client);
    if (CLEAN_ONLY) {
      await client.query('COMMIT');
      filesToDelete = true;
      console.log('Удалены демо-данные:', cleaned);
      if (filesToDelete) console.log('Удалено файлов:', deleteDemoFiles());
      return;
    }
    const seeded = await seed(client);
    await client.query('COMMIT');
    console.log('Демо-данные созданы:', {
      users: Object.keys(seeded.users).length,
      companies: Object.keys(seeded.companies).length,
      listings: Object.keys(seeded.listings).length,
    });
    console.log('\nВход для скриншотов:');
    console.log('  email:    anna@demo.invalid');
    console.log(`  password: ${seeded.password}`);
    console.log('\nЗатем удалить:');
    console.log('  node scripts/seed-demo.mjs --clean');
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Ошибка демо-данных:', err);
  process.exit(1);
});
