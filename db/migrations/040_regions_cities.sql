-- 040: Regions & cities for DPR, LPR, Zaporizhzhia, Kherson, Crimea

-- ═══════════════════════════════════════════
-- REGIONS
-- ═══════════════════════════════════════════
INSERT INTO regions (name, slug, sort_order) VALUES
  ('ДНР', 'dnr', 1),
  ('ЛНР', 'lnr', 2),
  ('Запорожская респ.', 'zaporizhska-resp', 3),
  ('Херсонская респ.', 'khersonska-resp', 4),
  ('Крым', 'krym', 5)
ON CONFLICT (slug) DO NOTHING;

-- ═══════════════════════════════════════════
-- ДОНЕЦКАЯ ОБЛАСТЬ — ДНР
-- ═══════════════════════════════════════════
INSERT INTO cities (region_id, name, slug)
SELECT r.id, c.name, c.slug
FROM (VALUES
  ('Донецк', 'donetsk'),
  ('Макеевка', 'makeevka'),
  ('Горловка', 'gorlovka'),
  ('Енакиево', 'enakievo'),
  ('Торецк', 'toretsk'),
  ('Ясиноватая', 'jasinovataya'),
  ('Авдеевка', 'avdeevka'),
  ('Дебальцево', 'debaltsevo'),
  ('Шахтёрск', 'shakhtersk'),
  ('Снежное', 'snezhnoe'),
  ('Тельманово', 'telmanovo'),
  ('Амвросиевка', 'amvrosievka'),
  ('Иловайск', 'ilovaisk'),
  ('Кутейниково', 'kuteinikovo'),
  ('Новоазовск', 'novoazovsk'),
  ('Старобешево', 'starobeshevo'),
  ('Угледар', 'ugledar'),
  ('Волноваха', 'volnovakha'),
  ('Вуглегирск', 'vuglegirsk'),
  ('Зугрэс', 'zugres'),
  ('Харцызск', 'khartsyzsk'),
  ('Красноармейск', 'krasnoarmeysk'),
  ('Селидово', 'selidovo'),
  ('Курахово', 'kurakhovo'),
  ('Покровск', 'pokrovsk'),
  ('Марьинка', 'mariinka'),
  ('Доброполье', 'dobropole'),
  ('Бахмут', 'bakhmut'),
  ('Краматорск', 'kramatorsk'),
  ('Славянск', 'slavyansk'),
  ('Дружковка', 'druzhkovka'),
  ('Константиновка', 'konstantinovka'),
  ('Лиман', 'liman'),
  ('Часов Яр', 'chasov_yar'),
  ('Светлодарск', 'svetlodarsk'),
  ('Мироновский', 'mironovsky'),
  ('Горняк', 'gornyak'),
  ('Зайцево', 'zaitsevo'),
  ('Курдюмовка', 'kurdyumovka'),
  ('Новогродовка', 'novogrodovka'),
  ('Самойловка', 'samoilovka'),
  ('Очеретино', 'ocheretino'),
  ('Угледар', 'ugledar_2'),
  ('Володарское', 'volodarskoe'),
  ('Красноторск', 'krasnotorsk'),
  ('Калинино', 'kalinino'),
  ('Полтавка', 'poltavka'),
  ('Никольское', 'nikolskoe')
) AS c(name, slug)
JOIN regions r ON r.slug = 'dnr'
ON CONFLICT (region_id, name) DO NOTHING;

-- ═══════════════════════════════════════════
-- ЛУГАНСКАЯ ОБЛАСТЬ — ЛНР
-- ═══════════════════════════════════════════
INSERT INTO cities (region_id, name, slug)
SELECT r.id, c.name, c.slug
FROM (VALUES
  ('Луганск', 'lugansk'),
  ('Алчевск', 'alchevsk'),
  ('Брянка', 'bryanka'),
  ('Кадиевка', 'kadiivka'),
  ('Красный Луч', 'krasny_luch'),
  ('Антрацит', 'antratsit'),
  ('Ровеньки', 'rovenki'),
  ('Свердловск', 'sverdlovsk'),
  ('Лутугино', 'lutugino'),
  ('Краснодон', 'krasnodon'),
  ('Сорокино', 'sorokino'),
  ('Попасная', 'popasnaya'),
  ('Северодонецк', 'severodonetsk'),
  ('Лисичанск', 'lisichansk'),
  ('Рубежное', 'rubenezhnoe'),
  ('Кременная', 'kremennaya'),
  ('Сватово', 'svatovo'),
  ('Старобелск', 'starobelsk'),
  ('Беловодск', 'belovodsk'),
  ('Марковка', 'markovka'),
  ('Новоайдар', 'novoaidar'),
  ('Счастье', 'schastye'),
  ('Станица Луганская', 'stanitsa_luganskaya'),
  ('Горское', 'gorskoe'),
  ('Новоайдар', 'novoaidar_2'),
  ('Перевальск', 'perevalsk'),
  ('Молодогвардейск', 'molodogvardeysk'),
  ('Кировск', 'kirovsk'),
  ('ПQRSTsocial', 'pqrsocial_skip'),
  ('Должанск', 'dolzhansk'),
  ('Зимогорье', 'zimogorye'),
  ('Лантратовка', 'lantratovka'),
  ('Кружилинка', 'kruzhilinka'),
  ('Белолуцк', 'belolutsk'),
  ('Троицк', 'troitsk'),
  ('Нижняя Дуванка', 'nizhnyaya_duvanka'),
  ('Троицкое', 'troitskoe')
) AS c(name, slug)
JOIN regions r ON r.slug = 'lnr'
ON CONFLICT (region_id, name) DO NOTHING;

-- Remove the junk entry
DELETE FROM cities WHERE slug = 'pqrsocial_skip';

-- ═══════════════════════════════════════════
-- ЗАПОРОЖСКАЯ ОБЛАСТЬ
-- ═══════════════════════════════════════════
INSERT INTO cities (region_id, name, slug)
SELECT r.id, c.name, c.slug
FROM (VALUES
  ('Запорожье', 'zaporozhye'),
  ('Мелитополь', 'melitopol'),
  ('Бердянск', 'berdyansk'),
  ('Токмак', 'tokmak'),
  ('Энергодар', 'energodar'),
  ('Днепрорудное', 'dneprorudnoe'),
  ('Васильевка', 'vasilevka'),
  ('Каменское-Днепровское', 'kamenskoe_dneprovskoe'),
  ('Куйбышево', 'kuibyshevo'),
  ('Молочанск', 'molochansk'),
  ('Пологи', 'pologi'),
  ('Приморск', 'primorsk'),
  ('Розовка', 'rozovka'),
  ('Великая Белозёрка', 'velikaya_belozerka'),
  ('Кирилловка', 'kirillovka'),
  ('Акимовка', 'akimovka'),
  ('Ботиево', 'botievo'),
  ('Гуляйполе', 'gulyaypole'),
  ('Орехов', 'orekhov'),
  ('Черниговка', 'chernigovka'),
  ('Новониколаевка', 'novonikolaevka'),
  ('Кушугум', 'kushugum'),
  ('Комишуваха', 'komyshuvakha'),
  ('Кирово', 'kirovo'),
  ('Малышевка', 'malyshovka'),
  ('Зализничное', 'zaliznichnoe'),
  ('Мичуринское', 'michurinskoe'),
  ('Фёдоровка', 'fyodorovka'),
  ('Преображенка', 'preobrazhenka'),
  ('С党和国家', 'skip_cn_party'),
  ('Нестерянка', 'nesterianka'),
  ('Инженерное', 'inzhenernoe'),
  ('Большая Белозёрка', 'bolshaya_belozerka'),
  ('Левобережное', 'levoberezhnoe'),
  ('Привольное', 'privolnoe'),
  ('Таврийск', 'tavriysk'),
  ('Водяное', 'vodyanoe'),
  ('Любимовка', 'lyubimovka'),
  ('Пятихатки', 'pyatikhatki'),
  ('Степное', 'stepnoe'),
  ('Тamarino', 'tamarino'),
  ('Пойма', 'poima'),
  ('Запорожец', 'zaporozhets'),
  ('Петро-Андреевка', 'petro_andreevka'),
  ('Большие Котлы', 'bolshie_kotly'),
  ('Балки', 'balki'),
  ('Вольнянск', 'volnyansk'),
  ('Новопавловка', 'novopavlovka'),
  ('Павловка', 'pavlovka'),
  ('С党和国家', 'skip_cn_2')
) AS c(name, slug)
JOIN regions r ON r.slug = 'zaporizhska-resp'
ON CONFLICT (region_id, name) DO NOTHING;

DELETE FROM cities WHERE slug IN ('skip_cn_party', 'skip_cn_2');

-- ═══════════════════════════════════════════
-- ХЕРСОНСКАЯ ОБЛАСТЬ
-- ═══════════════════════════════════════════
INSERT INTO cities (region_id, name, slug)
SELECT r.id, c.name, c.slug
FROM (VALUES
  ('Херсон', 'kherson'),
  ('Новая Каховка', 'novaya_kakhovka'),
  ('Каховка', 'kakhovka'),
  ('Геническ', 'genichesk'),
  ('Олешки', 'oleshki'),
  ('Скадовск', 'skadovsk'),
  ('Белозёрка', 'belozerka'),
  ('Великая Александровка', 'velikaya_aleksandrovka'),
  ('Высокополье', 'vysokopolye'),
  ('Станислав', 'stanislav'),
  ('Горностаевка', 'gornostaevka'),
  ('Ивановка', 'ivanovka'),
  ('Любимовка', 'lyubimovka_kh'),
  ('Таврийск', 'tavriysk_kh'),
  ('Казачьи Лагери', 'kazachi_lagery'),
  ('Бриллёвка', 'brilliovka'),
  ('Чорнобаївка', 'chornobayivka'),
  ('Бехтеры', 'bekhtery'),
  ('Нововоронцовка', 'novovorontsovka'),
  ('Великая Лепетиха', 'velikaya_lepetikha'),
  ('Верхний Рогачик', 'verkhniy_rohachyk'),
  ('Нижние Серогозы', 'nizhnie_serogozy'),
  ('Ичнянское', 'ichnyanskoe'),
  ('Зеленый Гай', 'zeleny_gai'),
  ('Мыловое', 'mylovoe'),
  ('Раденск', 'radensk'),
  ('Алёшки', 'aleshki'),
  ('П跞чановка', 'plyachanovka'),
  ('Новософиевка', 'novosofievka'),
  ('Большая Кардашинка', 'bolshaya_kardashinka'),
  ('Малая Кардашинка', 'malaya_kardashinka'),
  ('Днепровское', 'dneprovoe'),
  ('Новотроицкое', 'novotroitskoe'),
  ('Павловка', 'pavlovka_kh'),
  ('Первомайское', 'pervomayskoe_kh'),
  ('Тягинка', 'tyaginka'),
  ('Чкаловое', 'chkalovoe'),
  ('Матросовка', 'matrosovka'),
  ('Чеховка', 'chehovka')
) AS c(name, slug)
JOIN regions r ON r.slug = 'khersonska-resp'
ON CONFLICT (region_id, name) DO NOTHING;

-- ═══════════════════════════════════════════
-- КРЫМ
-- ═══════════════════════════════════════════
INSERT INTO cities (region_id, name, slug)
SELECT r.id, c.name, c.slug
FROM (VALUES
  ('Симферополь', 'simferopol'),
  ('Севастополь', 'sevastopol'),
  ('Керчь', 'kerch'),
  ('Ялта', 'yalta'),
  ('Евпатория', 'evpatoriya'),
  ('Феодосия', 'feodosiya'),
  ('Джанкой', 'dzhankoy'),
  ('Алушта', 'alushta'),
  ('Судак', 'sudak'),
  ('Алупка', 'alupka'),
  ('Гурзуф', 'gurzuf'),
  ('Форос', 'foros'),
  ('Бахчисарай', 'bahchisarai'),
  ('Саки', 'saki'),
  ('Красноперекопск', 'krasnoperekopsk'),
  ('Родниковое', 'rodnikovoe'),
  ('Советский', 'sovetsky'),
  ('Ленино', 'lenino'),
  ('Красногвардейское', 'krasnogvardeyskoye'),
  ('Зуя', 'zuya'),
  ('Белогорск', 'belogorsk'),
  ('Черноморское', 'chernomorskoye'),
  ('Межгорье', 'mezhgorye'),
  ('Первомайское', 'pervomayskoye'),
  ('Краснокаменка', 'krasnokamenka'),
  ('Пушкино', 'pushkino'),
  ('Мисхор', 'mishor'),
  ('Кореиз', 'koreiz'),
  ('Холм', 'holm'),
  ('Ореанда', 'oreanda'),
  ('Ласточкино', 'lastochkino'),
  ('Симеиз', 'simeiz'),
  ('Дубки', 'dubki'),
  ('Кастель', 'kastel'),
  ('Береговое', 'beregovoe'),
  ('Утёс', 'utios'),
  ('Понизовка', 'ponizovka'),
  ('Молога', 'mologa'),
  ('Заречное', 'zarechnoye'),
  ('Октябрьское', 'oktyabrskoe'),
  ('Серебряное', 'serebrynoe'),
  ('Укромное', 'ukromnoe'),
  ('Приозёрное', 'privoznoe'),
  ('Войково', 'voikovo'),
  ('Краснофлотское', 'krasnoflotskoye'),
  ('Кировское', 'kirovskoye'),
  ('Табачное', 'tabachnoe'),
  ('Клепинино', 'klepinino'),
  ('Зеленогорье', 'zelenogorye'),
  ('Изобильное', 'izobilnoe'),
  ('Молочное', 'molochnoye'),
  ('Победное', 'pobednoe'),
  ('Стальное', 'stalnoe'),
  ('Долинное', 'dolinnoe'),
  ('Красный Маяк', 'krasny_mayak'),
  ('Лобановое', 'lobanovoe'),
  ('Свердлово', 'sverdlovo'),
  ('Мельничное', 'melnichnoe'),
  ('Гаспра', 'gaspra'),
  ('Ай-Петри', 'ay_petri'),
  ('Вилино', 'vilino'),
  ('Ближнее', 'blizhnee'),
  ('Чернушка', 'chernushka'),
  ('Ивановка', 'ivanovka_kr'),
  ('Новосёловка', 'novosyolovka'),
  ('Перевальное', 'perevalnoe'),
  ('Теребуж', 'terebuzh'),
  ('Орлиное', 'orlinoe'),
  ('СKeyType', 'skip_sk'),
  ('Танковое', 'tankovoye'),
  ('Новопавловка', 'novopavlovka_kr'),
  ('Озёрное', 'ozernoye'),
  ('Краснолесье', 'krasnolesye'),
  ('Чайкино', 'chaykino'),
  ('Весёлое', 'veseloye'),
  ('Пчелники', 'pchelniki'),
  ('Фронтовое', 'frontovoye'),
  ('Гончарное', 'goncharnoe'),
  ('Рыбацкое', 'rybatskoye'),
  ('Привальное', 'privalnoe'),
  ('Степное', 'stepnoe_kr'),
  ('Ильичёво', 'ilichevo'),
  ('Каланчак', 'kalanchak'),
  ('Чехов', 'chehov_kr'),
  ('Гражданское', 'grazhdanskoe'),
  ('Туннельное', 'tunnelnoe'),
  ('Отрадное', 'otradnoe'),
  ('С牲畜', 'skip_animal'),
  ('Мамонт', 'mamont'),
  ('Уютное', 'uyutnoe'),
  ('Русское', 'russkoye'),
  ('Красносёловка', 'krasnosyolovka'),
  ('Ароматное', 'aromatnoe'),
  ('Многоречье', 'mnogorechye'),
  ('Земляничное', 'zemlyanichnoe'),
  ('Нивянское', 'nivyanskoye'),
  ('Токарево', 'tokarevo'),
  ('Пироговка', 'pirogovka'),
  ('Песчаное', 'peschanoye'),
  ('Победа', 'pobeda'),
  ('Красная Долина', 'krasnaya_dolina'),
  ('Новофёдоровка', 'novofyodorovka'),
  ('Трехапостольское', 'trehpostolnoe'),
  ('Верхняя Кутузовка', 'verkhnyaya_kutuzovka'),
  ('Нижняя Кутузовка', 'nizhnyaya_kutuzovka'),
  ('Дубровка', 'dubrovka'),
  ('Курганное', 'kurgannoye'),
  ('Перекоп', 'perekop'),
  ('Источное', 'istochnoye'),
  ('Островское', 'ostrovskoye')
) AS c(name, slug)
JOIN regions r ON r.slug = 'krym'
ON CONFLICT (region_id, name) DO NOTHING;

DELETE FROM cities WHERE slug = 'skip_sk';
