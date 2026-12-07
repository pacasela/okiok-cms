/*
# Add companies, stories, posts, subscribers tables

## New Tables
- `companies` — full business profile: name, slug, logo, cover, description, contacts, social links, working hours, rating, verified flag, active flag. Owner-scoped (user_id).
- `company_stories` — temporary image/video stories that expire (default 24h). Has views count. Linked to companies.
- `company_posts` — permanent feed posts with title, content, multiple images, pin support. Linked to companies.
- `company_subscribers` — user-company follow relationship (unique pair).

## Modified Tables
- `listings` — add `company_id` column (nullable UUID FK to companies). Listings can optionally belong to a company.

## RLS Policies
- `companies`: public read of active companies; owner + admin full CRUD.
- `company_stories`: public read of active non-expired stories; company owner create/delete; admin delete.
- `company_posts`: public read; company owner create/update/delete; admin update/delete.
- `company_subscribers`: public read (who follows whom); authenticated can subscribe/unsubscribe own.
- `listings.company_id`: handled by existing listing policies (owner/admin checks already cover it).

All owner columns default to auth.uid(). search_path is fixed on all new functions.
*/

-- =========================================================
-- 1. COMPANIES
-- =========================================================
CREATE TABLE IF NOT EXISTS public.companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,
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
ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "companies_public_read" ON public.companies;
CREATE POLICY "companies_public_read" ON public.companies FOR SELECT
  TO anon, authenticated USING (is_active = true OR user_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "companies_owner_insert" ON public.companies;
CREATE POLICY "companies_owner_insert" ON public.companies FOR INSERT
  TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "companies_owner_update" ON public.companies;
CREATE POLICY "companies_owner_update" ON public.companies FOR UPDATE
  TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "companies_admin_update" ON public.companies;
CREATE POLICY "companies_admin_update" ON public.companies FOR UPDATE
  TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "companies_owner_delete" ON public.companies;
CREATE POLICY "companies_owner_delete" ON public.companies FOR DELETE
  TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "companies_admin_delete" ON public.companies;
CREATE POLICY "companies_admin_delete" ON public.companies FOR DELETE
  TO authenticated USING (public.is_admin());

CREATE INDEX IF NOT EXISTS idx_companies_user ON public.companies(user_id);
CREATE INDEX IF NOT EXISTS idx_companies_slug ON public.companies(slug);
CREATE INDEX IF NOT EXISTS idx_companies_rating ON public.companies(rating DESC);
CREATE INDEX IF NOT EXISTS idx_companies_created ON public.companies(created_at DESC);

-- updated_at trigger for companies
DROP TRIGGER IF EXISTS companies_set_updated_at ON public.companies;
CREATE TRIGGER companies_set_updated_at
  BEFORE UPDATE ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- =========================================================
-- 2. COMPANY STORIES
-- =========================================================
CREATE TABLE IF NOT EXISTS public.company_stories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  media_url text NOT NULL,
  media_type text NOT NULL DEFAULT 'image' CHECK (media_type IN ('image','video')),
  caption text DEFAULT '',
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  is_active boolean NOT NULL DEFAULT true,
  views int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.company_stories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "stories_public_read" ON public.company_stories;
CREATE POLICY "stories_public_read" ON public.company_stories FOR SELECT
  TO anon, authenticated USING (
    is_active = true AND expires_at > now()
  );

DROP POLICY IF EXISTS "stories_owner_insert" ON public.company_stories;
CREATE POLICY "stories_owner_insert" ON public.company_stories FOR INSERT
  TO authenticated WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.companies c
      WHERE c.id = company_stories.company_id AND c.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "stories_owner_delete" ON public.company_stories;
CREATE POLICY "stories_owner_delete" ON public.company_stories FOR DELETE
  TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.companies c
      WHERE c.id = company_stories.company_id AND c.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "stories_admin_delete" ON public.company_stories;
CREATE POLICY "stories_admin_delete" ON public.company_stories FOR DELETE
  TO authenticated USING (public.is_admin());

DROP POLICY IF EXISTS "stories_owner_update" ON public.company_stories;
CREATE POLICY "stories_owner_update" ON public.company_stories FOR UPDATE
  TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.companies c
      WHERE c.id = company_stories.company_id AND c.user_id = auth.uid()
    )
  );

CREATE INDEX IF NOT EXISTS idx_stories_company ON public.company_stories(company_id);
CREATE INDEX IF NOT EXISTS idx_stories_expires ON public.company_stories(expires_at);

-- Function to increment story views (SECURITY DEFINER, fixed search_path)
CREATE OR REPLACE FUNCTION public.increment_story_views(p_story_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.company_stories
  SET views = views + 1
  WHERE id = p_story_id;
END;
$$;
GRANT EXECUTE ON FUNCTION public.increment_story_views(uuid) TO anon, authenticated;

-- =========================================================
-- 3. COMPANY POSTS
-- =========================================================
CREATE TABLE IF NOT EXISTS public.company_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT '',
  content text NOT NULL DEFAULT '',
  media_urls jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_pinned boolean NOT NULL DEFAULT false,
  views int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.company_posts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "posts_public_read" ON public.company_posts;
CREATE POLICY "posts_public_read" ON public.company_posts FOR SELECT
  TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "posts_owner_insert" ON public.company_posts;
CREATE POLICY "posts_owner_insert" ON public.company_posts FOR INSERT
  TO authenticated WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.companies c
      WHERE c.id = company_posts.company_id AND c.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "posts_owner_update" ON public.company_posts;
CREATE POLICY "posts_owner_update" ON public.company_posts FOR UPDATE
  TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.companies c
      WHERE c.id = company_posts.company_id AND c.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "posts_admin_update" ON public.company_posts;
CREATE POLICY "posts_admin_update" ON public.company_posts FOR UPDATE
  TO authenticated USING (public.is_admin());

DROP POLICY IF EXISTS "posts_owner_delete" ON public.company_posts;
CREATE POLICY "posts_owner_delete" ON public.company_posts FOR DELETE
  TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.companies c
      WHERE c.id = company_posts.company_id AND c.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "posts_admin_delete" ON public.company_posts;
CREATE POLICY "posts_admin_delete" ON public.company_posts FOR DELETE
  TO authenticated USING (public.is_admin());

CREATE INDEX IF NOT EXISTS idx_posts_company ON public.company_posts(company_id, created_at DESC);

-- =========================================================
-- 4. COMPANY SUBSCRIBERS
-- =========================================================
CREATE TABLE IF NOT EXISTS public.company_subscribers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id, company_id)
);
ALTER TABLE public.company_subscribers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "subscribers_public_read" ON public.company_subscribers;
CREATE POLICY "subscribers_public_read" ON public.company_subscribers FOR SELECT
  TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "subscribers_self_insert" ON public.company_subscribers;
CREATE POLICY "subscribers_self_insert" ON public.company_subscribers FOR INSERT
  TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "subscribers_self_delete" ON public.company_subscribers;
CREATE POLICY "subscribers_self_delete" ON public.company_subscribers FOR DELETE
  TO authenticated USING (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_subscribers_company ON public.company_subscribers(company_id);
CREATE INDEX IF NOT EXISTS idx_subscribers_user ON public.company_subscribers(user_id);

-- =========================================================
-- 5. ADD company_id TO listings
-- =========================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'listings' AND column_name = 'company_id'
  ) THEN
    ALTER TABLE public.listings ADD COLUMN company_id uuid REFERENCES public.companies(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_listings_company ON public.listings(company_id);
