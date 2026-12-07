/*
# Fix security audit findings

Addresses all warnings from the Supabase security audit:

## 1. Function Search Path Mutable (4 functions)
All functions had a mutable search_path, which allows search path injection.
Fix: add `SET search_path = public, pg_temp` to every function definition.

## 2. Public Bucket Allows Listing
The SELECT policy `listing_images_public_read` on `storage.objects` allowed
clients to LIST all files in the bucket. Public buckets serve object URLs
directly without needing a SELECT policy — the broad policy only exposes
file enumeration. Fix: DROP the SELECT policy.

## 3 & 4. Public/Authenticated Can Execute SECURITY DEFINER Functions

### handle_new_user()
This is a TRIGGER function (fires on auth.users INSERT). It must NOT be
callable via REST by anon or authenticated users.
Fix: REVOKE EXECUTE from anon and authenticated. Triggers still fire
normally — trigger execution is not governed by EXECUTE privileges.

### is_admin()
Was SECURITY DEFINER to bypass RLS on profiles. But profiles already has
a public SELECT policy (`profiles_public_read` → USING(true) for all),
so the invoker can read profiles directly. No bypass needed.
Fix: recreate as SECURITY INVOKER with fixed search_path.

### increment_listing_views()
Intentionally callable by anon visitors to bump view counters on listing
detail pages. The function only does `SET views_count = views_count + 1`
with a uuid parameter — no injection surface, no sensitive data access.
Kept as SECURITY DEFINER with fixed search_path because:
  - SECURITY INVOKER would require an UPDATE RLS policy for anon on
    listings, which would expose ALL columns to direct API updates
    (RLS is row-level, not column-level).
  - Column-level GRANTs (GRANT UPDATE(views_count) only) would work but
    require revoking broad default table grants, risking breakage.
The search_path fix eliminates the only real attack vector (path injection).
*/

-- =========================================================
-- 1. Fix search_path on all functions + adjust security levels
-- =========================================================

-- is_admin: switch to SECURITY INVOKER + fixed search_path
-- (works because profiles has a public SELECT policy)
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
SECURITY INVOKER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin'
  );
$$;

-- increment_listing_views: keep SECURITY DEFINER (intentional — anon needs
-- to bump views) but fix search_path
CREATE OR REPLACE FUNCTION public.increment_listing_views(p_listing_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.listings
  SET views_count = views_count + 1
  WHERE id = p_listing_id;
END;
$$;

-- Re-grant EXECUTE (recreating the function may have reset grants)
GRANT EXECUTE ON FUNCTION public.is_admin() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_listing_views(uuid) TO anon, authenticated;

-- handle_new_user: keep SECURITY DEFINER (trigger needs to insert into
-- profiles) + fix search_path, then REVOKE EXECUTE from anon/authenticated
-- so it can't be called via REST
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, name, phone)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'name', ''),
    COALESCE(NEW.raw_user_meta_data->>'phone', '')
  );
  RETURN NEW;
END;
$$;

-- Re-create the trigger (function OID changed)
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Revoke direct REST/RPC access to the trigger function
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM anon, authenticated;

-- set_updated_at: fix search_path (not SECURITY DEFINER, but still flagged)
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- Re-create the updated_at trigger (function OID changed)
DROP TRIGGER IF EXISTS listings_set_updated_at ON public.listings;
CREATE TRIGGER listings_set_updated_at
  BEFORE UPDATE ON public.listings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- =========================================================
-- 2. Remove broad SELECT policy on storage.objects for the public bucket
--    (public bucket URLs work without it; the policy only enables file listing)
-- =========================================================
DROP POLICY IF EXISTS "listing_images_public_read" ON storage.objects;
