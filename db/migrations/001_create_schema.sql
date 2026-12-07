/*
# Board classifieds — full schema (PostgreSQL)

This migration recreates the Supabase schema for a standalone PostgreSQL
database. It is dependency-ordered: companies are created before listings
because listings.company_id references companies.

Note: profiles.id no longer references auth.users; it defaults to
gen_random_uuid(). All Supabase-specific constructs (auth.uid(),
auth.users triggers, RLS policies) are dropped because auth is handled
by the Node/Express server via JWT.
*/

-- =========================================================
-- EXTENSIONS
-- =========================================================
CREATE EXTENSION IF NOT EXISTS pgcrypto; -- gen_random_uuid()

-- =========================================================
-- HELPER FUNCTIONS (standalone)
-- =========================================================
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- =========================================================
-- 1. PROFILES
-- =========================================================
CREATE TABLE IF NOT EXISTS profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  password_hash text NOT NULL DEFAULT '',
  name text NOT NULL DEFAULT '',
  phone text DEFAULT '',
  role text NOT NULL DEFAULT 'user' CHECK (role IN ('user','business','admin')),
  business_name text DEFAULT '',
  business_logo text DEFAULT '',
  business_description text DEFAULT '',
  is_blocked boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- =========================================================
-- 2. CATEGORIES
-- =========================================================
CREATE TABLE IF NOT EXISTS categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text UNIQUE NOT NULL,
  icon text NOT NULL DEFAULT 'Tag',
  parent_id uuid REFERENCES categories(id) ON DELETE SET NULL,
  sort_order int NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_categories_parent ON categories(parent_id);
CREATE INDEX IF NOT EXISTS idx_categories_sort ON categories(sort_order);

-- =========================================================
-- 3. COMPANIES (before listings — listings.company_id references it)
-- =========================================================
CREATE TABLE IF NOT EXISTS companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  name text NOT NULL,
  slug text UNIQUE NOT NULL,
  logo text DEFAULT '',
  cover_image text DEFAULT '',
  description text DEFAULT '',
  phone text DEFAULT '',
  email text DEFAULT '',
  website text DEFAULT '',
  social_links jsonb NOT NULL DEFAULT '[]'::jsonb,
  address text DEFAULT '',
  working_hours jsonb NOT NULL DEFAULT '{}'::jsonb,
  rating numeric(2,1) NOT NULL DEFAULT 0.0,
  reviews_count int NOT NULL DEFAULT 0,
  is_verified boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_companies_user ON companies(user_id);
CREATE INDEX IF NOT EXISTS idx_companies_slug ON companies(slug);
CREATE INDEX IF NOT EXISTS idx_companies_rating ON companies(rating DESC);
CREATE INDEX IF NOT EXISTS idx_companies_created ON companies(created_at DESC);

-- =========================================================
-- 4. LISTINGS
-- =========================================================
CREATE TABLE IF NOT EXISTS listings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  slug text UNIQUE NOT NULL,
  description text NOT NULL DEFAULT '',
  price numeric(12,2) NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'RUB',
  category_id uuid REFERENCES categories(id) ON DELETE SET NULL,
  city text NOT NULL DEFAULT '',
  district text DEFAULT '',
  images jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','boosted','completed','draft','blocked')),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  phone text DEFAULT '',
  hide_phone boolean NOT NULL DEFAULT false,
  views_count int NOT NULL DEFAULT 0,
  condition text DEFAULT '' CHECK (condition IN ('','new','used')),
  is_featured boolean NOT NULL DEFAULT false,
  featured_until timestamptz,
  company_id uuid REFERENCES companies(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_listings_category ON listings(category_id);
CREATE INDEX IF NOT EXISTS idx_listings_status ON listings(status);
CREATE INDEX IF NOT EXISTS idx_listings_city ON listings(city);
CREATE INDEX IF NOT EXISTS idx_listings_user ON listings(user_id);
CREATE INDEX IF NOT EXISTS idx_listings_created ON listings(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_listings_featured ON listings(is_featured);
CREATE INDEX IF NOT EXISTS idx_listings_slug ON listings(slug);
CREATE INDEX IF NOT EXISTS idx_listings_company ON listings(company_id);

-- =========================================================
-- 5. FAVORITES
-- =========================================================
CREATE TABLE IF NOT EXISTS favorites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  listing_id uuid NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id, listing_id)
);
CREATE INDEX IF NOT EXISTS idx_favorites_user ON favorites(user_id);

-- =========================================================
-- 6. CONVERSATIONS
-- =========================================================
CREATE TABLE IF NOT EXISTS conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid REFERENCES listings(id) ON DELETE CASCADE,
  buyer_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  seller_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(listing_id, buyer_id)
);
CREATE INDEX IF NOT EXISTS idx_conversations_buyer ON conversations(buyer_id);
CREATE INDEX IF NOT EXISTS idx_conversations_seller ON conversations(seller_id);

-- =========================================================
-- 7. MESSAGES
-- =========================================================
CREATE TABLE IF NOT EXISTS messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  body text NOT NULL,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at);

-- =========================================================
-- 8. SITE SETTINGS (singleton)
-- =========================================================
CREATE TABLE IF NOT EXISTS site_settings (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  site_name text NOT NULL DEFAULT 'Объявления',
  logo text DEFAULT '',
  contact_email text DEFAULT 'support@obyavleniya.ru',
  contact_phone text DEFAULT '+7 800 000-00-00',
  rules text NOT NULL DEFAULT 'Запрещается размещать объявления, нарушающие законодательство РФ. Запрещены оскорбления, спам и обман.',
  hero_title text DEFAULT 'Найдите всё, что нужно',
  hero_subtitle text DEFAULT 'Тысячи объявлений по всей стране',
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- =========================================================
-- 9. PROMOTIONS
-- =========================================================
CREATE TABLE IF NOT EXISTS promotions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text UNIQUE NOT NULL,
  description text DEFAULT '',
  price numeric(10,2) NOT NULL DEFAULT 0,
  duration_days int NOT NULL DEFAULT 7,
  color text DEFAULT '',
  sort_order int NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true
);

-- =========================================================
-- 10. LISTING PROMOTIONS
-- =========================================================
CREATE TABLE IF NOT EXISTS listing_promotions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid REFERENCES listings(id) ON DELETE CASCADE,
  promotion_id uuid NOT NULL REFERENCES promotions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- =========================================================
-- 11. COMPANY STORIES
-- =========================================================
CREATE TABLE IF NOT EXISTS company_stories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  media_url text NOT NULL,
  media_type text NOT NULL DEFAULT 'image' CHECK (media_type IN ('image','video')),
  caption text DEFAULT '',
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  is_active boolean NOT NULL DEFAULT true,
  views int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_stories_company ON company_stories(company_id);
CREATE INDEX IF NOT EXISTS idx_stories_expires ON company_stories(expires_at);

-- =========================================================
-- 12. COMPANY POSTS
-- =========================================================
CREATE TABLE IF NOT EXISTS company_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT '',
  content text NOT NULL DEFAULT '',
  media_urls jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_pinned boolean NOT NULL DEFAULT false,
  views int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_posts_company ON company_posts(company_id, created_at DESC);

-- =========================================================
-- 13. COMPANY SUBSCRIBERS
-- =========================================================
CREATE TABLE IF NOT EXISTS company_subscribers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id, company_id)
);
CREATE INDEX IF NOT EXISTS idx_subscribers_company ON company_subscribers(company_id);
CREATE INDEX IF NOT EXISTS idx_subscribers_user ON company_subscribers(user_id);

-- =========================================================
-- FUNCTIONS (after tables exist)
-- =========================================================
CREATE OR REPLACE FUNCTION increment_listing_views(p_listing_id uuid)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE listings
  SET views_count = views_count + 1
  WHERE id = p_listing_id;
END;
$$;

CREATE OR REPLACE FUNCTION increment_story_views(p_story_id uuid)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE company_stories
  SET views = views + 1
  WHERE id = p_story_id;
END;
$$;

-- =========================================================
-- TRIGGERS
-- =========================================================
DROP TRIGGER IF EXISTS listings_set_updated_at ON listings;
CREATE TRIGGER listings_set_updated_at
  BEFORE UPDATE ON listings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS companies_set_updated_at ON companies;
CREATE TRIGGER companies_set_updated_at
  BEFORE UPDATE ON companies
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS company_posts_set_updated_at ON company_posts;
CREATE TRIGGER company_posts_set_updated_at
  BEFORE UPDATE ON company_posts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();