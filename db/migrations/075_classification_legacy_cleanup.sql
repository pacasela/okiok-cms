-- 075: архивируем устаревшие дубли характеристик, чтобы в мастер публикации
-- и каталоге не было двух почти одинаковых полей (например «Привод» select и
-- «Привод» dictionary). Старые значения объявлений НЕ удаляются: они по-прежнему
-- отображаются в карточках через listing_filter_values → category_filters.

UPDATE category_filters cf
SET is_archived = true, updated_at = NOW()
FROM categories c
WHERE cf.category_id = c.id
  AND (
    (c.slug = 'auto-cars' AND cf.key IN ('drive', 'owners'))
    OR (c.slug = 'computers-laptops' AND cf.key IN ('storage_type'))
    OR (c.slug = 'jobs-vacancies' AND cf.key IN ('employment_type', 'salary'))
    OR (c.slug = 'phones-smartphones' AND cf.key IN ('ram', 'storage', 'phones_condition', 'battery', 'screen'))
    OR (c.slug = 'realty-flats' AND cf.key IN ('building_type', 'renovation'))
  )
  AND cf.is_archived = false;

-- Уровни категорий (levels) остаются как есть: новые dictionary-поля уже
-- описаны в 074 и дублируют legacy-селекты, которые мы здесь архивируем.
