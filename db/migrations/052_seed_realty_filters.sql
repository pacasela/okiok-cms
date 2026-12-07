-- =========================================================
-- 052_seed_realty_filters.sql — фильтры для недвижимости
--
-- options — jsonb вида [{"value":"...","label":"..."}]: value уходит
-- в подбор и хранится у объявления, label видит человек.
-- sort_order — порядок в форме объявления и в панели подбора.
--
-- Идемпотентно: повторный прогон обновляет фильтры по (category_id, key).
-- =========================================================

INSERT INTO category_filters
  (category_id, key, label, type, options, unit, placeholder,
   min_value, max_value, is_required, is_filterable, sort_order)
SELECT c.id,
       v.key, v.label, v.type, v.options, v.unit, v.placeholder,
       v.min_value, v.max_value, v.is_required, v.is_filterable, v.sort_order
FROM categories c
JOIN (VALUES
  -- ============================ Квартиры ============================
  ('realty-flats', 'rooms', 'Комнат', 'select',
   '[{"value":"1","label":"1"},{"value":"2","label":"2"},{"value":"3","label":"3"},{"value":"4","label":"4"},{"value":"5","label":"5 и более"}]'::jsonb,
   NULL::text, NULL::text, NULL::numeric, NULL::numeric, true, true, 10),
  ('realty-flats', 'deal_type', 'Тип сделки', 'select',
   '[{"value":"sale","label":"Продажа"},{"value":"rent","label":"Аренда"}]'::jsonb,
   NULL, NULL, NULL, NULL, true, true, 20),
  ('realty-flats', 'area', 'Площадь', 'range', '[]'::jsonb,
   'м²', NULL, 10, 1000, true, true, 30),
  ('realty-flats', 'floor', 'Этаж', 'range', '[]'::jsonb,
   'эт.', NULL, 1, 60, false, true, 40),
  ('realty-flats', 'building_type', 'Тип дома', 'select',
   '[{"value":"panel","label":"Панельный"},{"value":"brick","label":"Кирпичный"},{"value":"monolith","label":"Монолитный"},{"value":"brick_panel","label":"Кирпично-панельный"},{"value":"blocks","label":"Блочный"},{"value":"wood","label":"Деревянный"},{"value":"other","label":"Другой"}]'::jsonb,
   NULL, NULL, NULL, NULL, false, true, 50),
  ('realty-flats', 'renovation', 'Состояние', 'select',
   '[{"value":"new","label":"Новостройка"},{"value":"euro","label":"Евроремонт"},{"value":"cosmetic","label":"Косметический"},{"value":"no","label":"Требует ремонта"}]'::jsonb,
   NULL, NULL, NULL, NULL, false, true, 60),
  ('realty-flats', 'furniture', 'Мебель и техника', 'multiselect',
   '[{"value":"furniture","label":"Мебель"},{"value":"fridge","label":"Холодильник"},{"value":"washer","label":"Стиральная машина"},{"value":"tv","label":"Телевизор"},{"value":"ac","label":"Кондиционер"}]'::jsonb,
   NULL, NULL, NULL, NULL, false, true, 70),

  -- ============================== Дома ==============================
  ('realty-houses', 'deal_type', 'Тип сделки', 'select',
   '[{"value":"sale","label":"Продажа"},{"value":"rent","label":"Аренда"}]'::jsonb,
   NULL, NULL, NULL, NULL, true, true, 10),
  ('realty-houses', 'area', 'Площадь дома', 'range', '[]'::jsonb,
   'м²', NULL, 20, 2000, true, true, 20),
  ('realty-houses', 'plot_area', 'Площадь участка', 'range', '[]'::jsonb,
   'сот.', NULL, 0, 500, false, true, 30),
  ('realty-houses', 'floors', 'Этажей', 'range', '[]'::jsonb,
   NULL, NULL, 1, 5, true, true, 40),
  ('realty-houses', 'utilities', 'Коммуникации', 'multiselect',
   '[{"value":"gas","label":"Газ"},{"value":"water","label":"Вода"},{"value":"sewer","label":"Канализация"},{"value":"electric","label":"Электричество"},{"value":"heating","label":"Отопление"}]'::jsonb,
   NULL, NULL, NULL, NULL, false, true, 50),

  -- ============================= Земля =============================
  ('realty-land', 'land_type', 'Тип участка', 'select',
   '[{"value":"garden","label":"Дача / садовый"},{"value":"building","label":"Под строительство"},{"value":"agri","label":"Сельхозземля"},{"value":"commercial","label":"Коммерческая"}]'::jsonb,
   NULL, NULL, NULL, NULL, true, true, 10),
  ('realty-land', 'area', 'Площадь', 'range', '[]'::jsonb,
   'сот.', NULL, 1, 1000, true, true, 20),
  ('realty-land', 'communications', 'Коммуникации', 'multiselect',
   '[{"value":"electric","label":"Электричество"},{"value":"water","label":"Вода"},{"value":"gas","label":"Газ"},{"value":"road","label":"Дорога"},{"value":"sewer","label":"Канализация"}]'::jsonb,
   NULL, NULL, NULL, NULL, false, true, 30),

  -- ======================== Коммерческая ============================
  ('realty-commercial', 'purpose', 'Назначение', 'select',
   '[{"value":"office","label":"Офис"},{"value":"retail","label":"Торговое помещение"},{"value":"warehouse","label":"Склад"},{"value":"production","label":"Производство"},{"value":"free","label":"Свободное"}]'::jsonb,
   NULL, NULL, NULL, NULL, true, true, 10),
  ('realty-commercial', 'area', 'Площадь', 'range', '[]'::jsonb,
   'м²', NULL, 10, 20000, true, true, 20),
  ('realty-commercial', 'floor', 'Этаж', 'range', '[]'::jsonb,
   'эт.', NULL, -3, 40, false, true, 30),

  -- ======================== Гаражи и парковки =======================
  ('realty-garages', 'garage_type', 'Тип', 'select',
   '[{"value":"garage","label":"Гараж"},{"value":"parking","label":"Парковочное место"},{"value":"box","label":"Бокс"}]'::jsonb,
   NULL, NULL, NULL, NULL, true, true, 10),
  ('realty-garages', 'area', 'Площадь', 'range', '[]'::jsonb,
   'м²', NULL, 5, 100, false, true, 20)
) AS v(category_slug, key, label, type, options, unit, placeholder,
      min_value, max_value, is_required, is_filterable, sort_order)
  ON c.slug = v.category_slug
ON CONFLICT (category_id, key) DO UPDATE
  SET label        = EXCLUDED.label,
      type         = EXCLUDED.type,
      options      = EXCLUDED.options,
      unit         = EXCLUDED.unit,
      placeholder  = EXCLUDED.placeholder,
      min_value    = EXCLUDED.min_value,
      max_value    = EXCLUDED.max_value,
      is_required  = EXCLUDED.is_required,
      is_filterable = EXCLUDED.is_filterable,
      sort_order   = EXCLUDED.sort_order;