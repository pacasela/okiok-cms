-- 127_taxonomy_filter_scope_fix.sql
-- Фильтры «Бренд / Модель / Память» для телефонов, ноутбуков и ТВ должны
-- наследоваться подкатегориями (смартфоны, игровые ноутбуки, телевизоры и т.д.),
-- а не действовать только на корневую категорию.
UPDATE category_filters f
   SET scope = 'subtree', updated_at = now()
  FROM categories c
 WHERE f.category_id = c.id
   AND c.slug IN ('phones', 'computers-laptops', 'electronics-av')
   AND f.key IN (
     'phone_brand', 'phone_model', 'phone_memory', 'condition',
     'laptop_brand', 'laptop_model', 'cpu', 'ram', 'storage',
     'tv_brand', 'tv_model', 'tv_diagonal', 'tv_resolution', 'tv_screen_type'
   );
