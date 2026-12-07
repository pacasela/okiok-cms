-- 102_company_categories.sql
--
-- Магазин внутри компании: собственные категории товаров и привязка
-- объявлений к ним. Категории ЖИВУТ внутри компании (не путать с глобальным
-- деревом categories) и управляются владельцем/модератором компании.
--
-- Важно: дефолтные категории НЕ создаются автоматически. Пусть владелец
-- сам решит, какая структура товара нужна его магазину. Ниже определена
-- опциональная функция seed_company_shop_categories(company_id) — её можно
-- вызвать вручную (например, из админки), если нужна быстрая витрина
-- «Новинки / Хиты / Скидки». Миграция её НЕ вызывает.
--
-- Идемпотентно: CREATE TABLE IF NOT EXISTS + ADD COLUMN IF NOT EXISTS,
-- поэтому файл безопасно повторно выполнить (в том числе внутри теста).
-- Все DDL транзакционные — откат возвращает схему в исходное состояние.

CREATE TABLE IF NOT EXISTS public.company_categories (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  slug        text NOT NULL CHECK (
    slug = lower(slug) AND slug ~ '^[a-z0-9][a-z0-9-]{0,79}$'
  ),
  description text NOT NULL DEFAULT '',
  sort_order  integer NOT NULL DEFAULT 0,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Слаг уникален в пределах компании, а не глобально: разные магазины
-- вправе использовать «sale» и «new» одновременно.
CREATE UNIQUE INDEX IF NOT EXISTS uq_company_categories_company_slug
  ON public.company_categories (company_id, slug);

CREATE INDEX IF NOT EXISTS idx_company_categories_company_sort
  ON public.company_categories (company_id, sort_order);

-- Категория товара — обычное объявление компании. NULL = товар не
-- разнесён по витрине. При удалении категории привязка снимается, но само
-- объявление остаётся (ON DELETE SET NULL).
ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS company_category_id uuid
  REFERENCES public.company_categories(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_listings_company_category
  ON public.listings (company_category_id);

COMMENT ON TABLE public.company_categories IS
  'Внутренние категории товаров магазина компании';
COMMENT ON COLUMN public.listings.company_category_id IS
  'Категория товара внутри компании; NULL — товар без категории витрины';

-- Опциональный сид. Намеренно НЕ вызывается миграцией: категории создаёт
-- владелец/модератор через CRUD /api/companies/:id/categories.
CREATE OR REPLACE FUNCTION public.seed_company_shop_categories(p_company_id uuid)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  INSERT INTO public.company_categories (company_id, name, slug, sort_order)
  VALUES
    (p_company_id, 'Новинки',      'new',         10),
    (p_company_id, 'Хиты продаж',  'bestsellers', 20),
    (p_company_id, 'Скидки',       'sale',        30)
  ON CONFLICT (company_id, slug) DO NOTHING;
END
$$;

COMMENT ON FUNCTION public.seed_company_shop_categories(uuid) IS
  'Опциональный сид трёх категорий витрины; вызывается вручную, не из миграции';
