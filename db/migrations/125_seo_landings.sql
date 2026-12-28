-- 125: SEO-посадочные страницы (программные лендинги).
-- Пример: «Купить Toyota Camry в Москве» = категория × город × значение фильтра,
-- со своим H1/title/description/текстом и счётчиком просмотров.
CREATE TABLE IF NOT EXISTS seo_landings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  category_id uuid REFERENCES categories(id) ON DELETE SET NULL,
  city text NOT NULL DEFAULT '',
  -- Одно значение фильтра категории, например brand = Toyota.
  filter_key text,
  filter_value text,
  h1 text NOT NULL DEFAULT '',
  title text,
  description text,
  text_body text,
  is_active boolean NOT NULL DEFAULT true,
  views_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_seo_landings_active ON seo_landings(is_active);
CREATE INDEX IF NOT EXISTS idx_seo_landings_category ON seo_landings(category_id);
