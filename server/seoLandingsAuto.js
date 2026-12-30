/**
 * Автоматические SEO-лендинги OkiOk.
 *
 * Генерирует и обновляет в seo_landings кластер страниц под запросы
 * «доска объявлений ДНР / ЛНР / Крым / новые регионы», «купить», «продать»,
 * «барахолка», города и популярные категории в этих регионах.
 *
 * Запускается при старте сервера (syncAutoSeoLandings) и вручную из админки
 * POST /api/seo-landings/admin/sync. Ручные страницы с другими slug не трогает;
 * страницы авто-кластера обновляет идемпотентно (ON CONFLICT slug).
 */
import pool from './db.js';

const REGIONS = [
  {
    key: 'dnr',
    region: 'dnr',
    name: 'ДНР',
    capName: 'ДНР',
    inName: 'в ДНР',
    genName: 'ДНР',
    fullName: 'Донецкой Народной Республике',
    slugBase: 'dnr',
    cities: [
      { name: 'Донецк', inName: 'в Донецке', slug: 'donetsk' },
      { name: 'Макеевка', inName: 'в Макеевке', slug: 'makeevka' },
      { name: 'Горловка', inName: 'в Горловке', slug: 'gorlovka' },
      { name: 'Енакиево', inName: 'в Енакиево', slug: 'enakievo' },
    ],
  },
  {
    key: 'lnr',
    region: 'lnr',
    name: 'ЛНР',
    capName: 'ЛНР',
    inName: 'в ЛНР',
    genName: 'ЛНР',
    fullName: 'Луганской Народной Республике',
    slugBase: 'lnr',
    cities: [
      { name: 'Луганск', inName: 'в Луганске', slug: 'lugansk' },
      { name: 'Северодонецк', inName: 'в Северодонецке', slug: 'severodoneck' },
      { name: 'Алчевск', inName: 'в Алчевске', slug: 'alchevsk' },
      { name: 'Станица Луганская', inName: 'в Станице Луганской', slug: 'stanica-luganskaya' },
    ],
  },
  {
    key: 'krym',
    region: 'krym',
    name: 'Крым',
    capName: 'Крым',
    inName: 'в Крыму',
    genName: 'Крыма',
    fullName: 'Республике Крым и Севастополе',
    slugBase: 'krym',
    cities: [
      { name: 'Симферополь', inName: 'в Симферополе', slug: 'simferopol' },
      { name: 'Севастополь', inName: 'в Севастополе', slug: 'sevastopol' },
      { name: 'Евпатория', inName: 'в Евпатории', slug: 'evpatoriya' },
      { name: 'Керчь', inName: 'в Керчи', slug: 'kerch' },
      { name: 'Феодосия', inName: 'в Феодосии', slug: 'feodosiya' },
      { name: 'Ялта', inName: 'в Ялте', slug: 'yalta' },
      { name: 'Джанкой', inName: 'в Джанкое', slug: 'dzhankoy' },
    ],
  },
  {
    key: 'novye-regiony',
    region: 'zaporizhska-resp,khersonska-resp',
    name: 'новые регионы',
    capName: 'Новые регионы',
    inName: 'в новых регионах',
    genName: 'новых регионов',
    fullName: 'Запорожской и Херсонской областях',
    slugBase: 'novye-regiony',
    cities: [
      { name: 'Запорожье', inName: 'в Запорожье', slug: 'zaporozhe' },
      { name: 'Мелитополь', inName: 'в Мелитополе', slug: 'melitopol' },
      { name: 'Бердянск', inName: 'в Бердянске', slug: 'berdyansk' },
      { name: 'Херсон', inName: 'в Херсоне', slug: 'kherson' },
      { name: 'Геническ', inName: 'в Геническе', slug: 'genichesk' },
    ],
  },
];

const CATEGORIES = [
  {
    slug: 'auto',
    name: 'Автомобили',
    phrase: 'автомобили, мотоциклы и запчасти',
    h1: 'Автомобили',
    slugPart: 'avto',
  },
  {
    slug: 'realty',
    name: 'Недвижимость',
    phrase: 'квартиры, дома, участки и коммерческую недвижимость',
    h1: 'Недвижимость',
    slugPart: 'nedvizhimost',
  },
  {
    slug: 'electronics',
    name: 'Электроника',
    phrase: 'смартфоны, компьютеры, бытовую технику и гаджеты',
    h1: 'Электроника',
    slugPart: 'elektronika',
  },
  {
    slug: 'jobs',
    name: 'Работа',
    phrase: 'вакансии и предложения работы',
    h1: 'Работа и вакансии',
    slugPart: 'rabota',
  },
  {
    slug: 'services',
    name: 'Услуги',
    phrase: 'строительство, ремонт, перевозки и бытовые услуги',
    h1: 'Услуги',
    slugPart: 'uslugi',
  },
  {
    slug: 'home-garden',
    name: 'Дом и сад',
    phrase: 'товары для дома, дачи и сада',
    h1: 'Дом и сад',
    slugPart: 'dom-i-sad',
  },
];

function cityList(region) {
  return region.cities.map((c) => c.name).join(', ');
}

function commonParagraphs() {
  return [
    'Публикация обычных объявлений на OkiOk бесплатна: зарегистрируйтесь, нажмите «Разместить», добавьте фото, описание и цену. Для продавцов доступны платные услуги продвижения, но для старта они не обязательны.',
    'Перед сделкой проверяйте товар при встрече, не переводите предоплату незнакомым людям и не сообщайте коды из SMS. Для магазинов и компаний доступны витрины с рейтингом, отзывами и отдельным адресом.',
  ];
}

function buildMain(region) {
  const cityNames = cityList(region);
  const title = region.key === 'novye-regiony'
    ? 'Доска объявлений в новых регионах — купить и продать | OkiOk'
    : `Доска объявлений ${region.capName} — купить и продать | OkiOk`;
  return {
    slug: `doska-obyavleniy-${region.slugBase}`,
    categorySlug: null,
    city: '',
    filterKey: 'region',
    filterValue: region.region,
    h1: region.key === 'novye-regiony'
      ? 'Доска объявлений в новых регионах — купить и продать'
      : `Доска объявлений ${region.capName} — купить и продать`,
    title,
    description: `Бесплатная доска объявлений ${region.capName}: купить и продать товары, автомобили, недвижимость, электронику и услуги ${region.inName}. Города: ${cityNames}.`,
    textBody: [
      `OkiOk — доска объявлений ${region.capName}: здесь можно купить и продать товары, автомобили, недвижимость, электронику, работу и услуги ${region.inName}. Размещайте объявления бесплатно и находите предложения рядом — ${region.fullName}.`,
      `На доске объявлений ${region.capName} представлены города: ${cityNames}. Выберите свой город или ищите по всей территории — объявления можно фильтровать по категории, цене, состоянию товара и продавцу.`,
      `Чтобы продать вещь ${region.inName}, зарегистрируйтесь на OkiOk, укажите название, описание, цену и добавьте фотографии. Объявление увидят покупатели из вашего города и других городов ${region.genName}.`,
      `Покупателям доступны разделы «Автомобили», «Недвижимость», «Электроника», «Работа», «Услуги» и «Дом и сад», а также магазины компаний с рейтингом и отзывами. Ищите выгодные предложения, сравнивайте цены и общайтесь с продавцом в чате на сайте.`,
      `На OkiOk регулярно появляются новые объявления ${region.inName}: подписывайтесь на поиск, добавляйте объявления в избранное и возвращайтесь, чтобы не пропустить свежие предложения.`,
      ...commonParagraphs(),
    ].join('\n\n'),
  };
}

function buildBuy(region) {
  return {
    slug: `kupit-${region.slugBase}`,
    categorySlug: null,
    city: '',
    filterKey: 'region',
    filterValue: region.region,
    h1: region.key === 'novye-regiony'
      ? 'Что купить в новых регионах — свежие объявления'
      : `Что купить ${region.inName} — свежие объявления`,
    title: `Купить ${region.inName}: объявления с ценами | OkiOk`,
    description: `Купить товары, авто, недвижимость и услуги ${region.inName} на доске объявлений OkiOk. Свежие предложения от частных продавцов и магазинов: ${cityList(region)}.`,
    textBody: [
      `Хотите купить товар или заказать услугу ${region.inName}? На доске объявлений OkiOk собраны предложения частных продавцов и магазинов ${region.fullName}: ${cityList(region)}.`,
      `Выбирайте категорию — автомобили, недвижимость, электроника, одежда, товары для дома, услуги и работа — и смотрите актуальные цены и фотографии. Для точного подбора используйте фильтры по городу, цене и характеристикам.`,
      `Свяжитесь с продавцом в чате OkiOk, уточните детали и договоритесь о встрече. Проверяйте товар перед оплатой и не отправляйте предоплату незнакомым людям.`,
      `Продавцам тоже просто: разместите объявление бесплатно ${region.inName}, чтобы вас увидели покупатели из ${region.genName}.`,
    ].join('\n\n'),
  };
}

function buildSell(region) {
  return {
    slug: `prodat-${region.slugBase}`,
    categorySlug: null,
    city: '',
    filterKey: 'region',
    filterValue: region.region,
    h1: region.key === 'novye-regiony'
      ? 'Продать товар или услугу в новых регионах'
      : `Продать товар или услугу ${region.inName}`,
    title: `Продать ${region.inName}: разместить объявление бесплатно | OkiOk`,
    description: `Продать вещь, авто, квартиру или услугу ${region.inName} бесплатно на доске объявлений OkiOk. Покупатели из городов: ${cityList(region)}.`,
    textBody: [
      `Продать вещь ${region.inName} можно бесплатно на OkiOk. Зарегистрируйтесь, нажмите «Разместить», выберите категорию, добавьте фотографии, честное описание и цену — объявление увидят покупатели ${region.inName}.`,
      `На доске объявлений уже ищут товары жители городов: ${cityList(region)}. Чем подробнее описание и лучше фото, тем быстрее найдётся покупатель.`,
      `Можно продавать и услуги: ремонт, строительство, перевозки, обучение, красота — укажите город и условия работы. Для магазинов доступны витрины компаний с отзывами и рейтингом.`,
      `Чтобы объявление заметили быстрее, используйте платные услуги продвижения: поднятие в топ, VIP или выделение цветом. Но само размещение остаётся бесплатным.`,
      ...commonParagraphs(),
    ].join('\n\n'),
  };
}

function buildFlea(region) {
  return {
    slug: `baraholka-${region.slugBase}`,
    categorySlug: null,
    city: '',
    filterKey: 'region',
    filterValue: region.region,
    h1: `Барахолка ${region.capName} — купить и продать бу вещи`,
    title: `Барахолка ${region.capName}: купить и продать б/у вещи | OkiOk`,
    description: `Барахолка ${region.capName}: купить и продать вещи с рук ${region.inName}. Б/у техника, одежда, мебель, авто и другие объявления — ${cityList(region)}.`,
    textBody: [
      `Барахолка ${region.capName} на OkiOk — это объявления от частных продавцов: одежда, мебель, техника, детские товары, инструменты, автомобили и многое другое ${region.inName}.`,
      `Купить б/у вещь выгодно: цены ниже, чем в магазине, а продать ненужное можно за пару минут — достаточно сделать фото и указать цену.`,
      `Ищите по городам: ${cityList(region)}. Используйте поиск и фильтры, сохраняйте интересные объявления в избранное и связывайтесь с продавцом в чате.`,
      `Соблюдайте простые правила безопасности: осматривайте товар при встрече, проверяйте комплектацию и не переводите деньги заранее.`,
      ...commonParagraphs(),
    ].join('\n\n'),
  };
}

function buildCity(region, city) {
  const citySlug = `doska-obyavleniy-${city.slug}`;
  const title = `Доска объявлений ${city.name} — купить и продать | OkiOk`;
  return {
    slug: citySlug,
    categorySlug: null,
    city: city.name,
    filterKey: null,
    filterValue: null,
    h1: `Доска объявлений ${city.name} — купить и продать`,
    title,
    description: `Доска объявлений ${city.name}: купить и продать товары, авто, недвижимость, электронику и услуги ${city.inName}. Объявления частных продавцов и магазинов — OkiOk.`,
    textBody: [
      `OkiOk — доска объявлений ${city.name}. Здесь можно купить и продать товары, автомобили, недвижимость, электронику, одежду, товары для дома и услуги ${city.inName}.`,
      `Объявления ${city.name} публикуются бесплатно: добавьте фото, описание, цену и контакт. Покупатели из ${region.genName} и других регионов найдут ваше предложение через поиск и категории.`,
      `На доске представлены разделы: «Автомобили», «Недвижимость», «Электроника», «Работа», «Услуги», «Дом и сад» и другие. Ищите выгодные предложения, сравнивайте цены, общайтесь с продавцом в чате.`,
      `Чтобы продать вещь быстрее, используйте платное продвижение — поднятие в топ, VIP или выделение цветом. Но для публикации объявления платить не нужно.`,
      ...commonParagraphs(),
    ].join('\n\n'),
  };
}

function buildCategoryRegion(region, cat) {
  const catIn = region.key === 'novye-regiony'
    ? `в новых регионах`
    : region.inName;
  return {
    slug: `${cat.slugPart}-${region.slugBase}`,
    categorySlug: cat.slug,
    city: '',
    filterKey: 'region',
    filterValue: region.region,
    h1: `${cat.h1} ${catIn} — купить и продать на доске объявлений`,
    title: `${cat.name} ${catIn} — доска объявлений OkiOk`,
    description: `${cat.name} ${catIn}: купить и продать ${cat.phrase}. Объявления с ценами и фото ${region.inName} — ${cityList(region)}.`,
    textBody: [
      `Раздел «${cat.name}» на доске объявлений OkiOk ${catIn}: здесь можно купить и продать ${cat.phrase}.`,
      `Объявления ${cat.phrase} публикуют жители городов: ${cityList(region)}. Смотрите фотографии, цены и описания, сравнивайте предложения и выбирайте подходящее.`,
      `Продавать просто: зарегистрируйтесь, нажмите «Разместить», выберите категорию «${cat.name}» и заполните характеристики — объявление появится в поиске и разделе.`,
      `Для быстрой продажи можно подключить платные услуги продвижения (поднятие, VIP, выделение), но размещение обычного объявления бесплатно.`,
      ...commonParagraphs(),
    ].join('\n\n'),
  };
}

/** Полный список автоматических лендингов. */
export function autoLandingDefinitions() {
  const out = [];
  for (const region of REGIONS) {
    out.push(buildMain(region));
    out.push(buildBuy(region));
    out.push(buildSell(region));
    out.push(buildFlea(region));
    for (const city of region.cities) out.push(buildCity(region, city));
    for (const cat of CATEGORIES) out.push(buildCategoryRegion(region, cat));
  }
  return out;
}

/**
 * Синхронизирует авто-лендинги с БД. Возвращает количество созданных/обновлённых.
 * Безопасно вызывать при каждом старте.
 */
export async function syncAutoSeoLandings(db = pool) {
  const defs = autoLandingDefinitions();
  const { rows: cats } = await db.query(
    "SELECT id, slug FROM categories WHERE is_active = true AND slug = ANY($1::text[])",
    [CATEGORIES.map((c) => c.slug)]
  );
  const catIdBySlug = new Map(cats.map((c) => [c.slug, c.id]));

  let saved = 0;
  for (const d of defs) {
    const categoryId = d.categorySlug ? catIdBySlug.get(d.categorySlug) ?? null : null;
    await db.query(
      `INSERT INTO seo_landings
         (slug, category_id, city, filter_key, filter_value, h1, title, description, text_body, is_active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,true)
       ON CONFLICT (slug) DO UPDATE SET
         category_id = EXCLUDED.category_id,
         city = EXCLUDED.city,
         filter_key = EXCLUDED.filter_key,
         filter_value = EXCLUDED.filter_value,
         h1 = EXCLUDED.h1,
         title = EXCLUDED.title,
         description = EXCLUDED.description,
         text_body = EXCLUDED.text_body,
         is_active = true,
         updated_at = now()`,
      [
        d.slug,
        categoryId,
        d.city,
        d.filterKey,
        d.filterValue,
        d.h1,
        d.title,
        d.description,
        d.textBody,
      ]
    );
    saved++;
  }
  return saved;
}
