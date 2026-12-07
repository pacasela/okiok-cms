/*
# Add RLS policies to all core tables

Now that all tables + helper functions exist (migration: create_tables),
attach the row-level-security policies.

Summary of access model:
- profiles: public read (seller directory); self-update; admin update.
- categories, site_settings, promotions: public read; admin-only write/update/delete.
- listings: public reads visible statuses; owner full CRUD on own; admin update/delete any.
- favorites: owner-scoped CRUD (authenticated).
- conversations, messages: participants-only read/insert; sender owns own messages.
- listing_promotions: owner + admin read; owner insert; admin update/delete.
*/

-- PROFILES
DROP POLICY IF EXISTS "profiles_public_read" ON public.profiles;
CREATE POLICY "profiles_public_read" ON public.profiles FOR SELECT
  TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "profiles_self_update" ON public.profiles;
CREATE POLICY "profiles_self_update" ON public.profiles FOR UPDATE
  TO authenticated USING (auth.uid() = id) WITH CHECK (
    auth.uid() = id
    AND role IN ('user','company','moderator')
  );

DROP POLICY IF EXISTS "profiles_admin_update" ON public.profiles;
CREATE POLICY "profiles_admin_update" ON public.profiles FOR UPDATE
  TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- CATEGORIES
DROP POLICY IF EXISTS "categories_public_read" ON public.categories;
CREATE POLICY "categories_public_read" ON public.categories FOR SELECT
  TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "categories_admin_write" ON public.categories;
CREATE POLICY "categories_admin_write" ON public.categories FOR INSERT
  TO authenticated WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "categories_admin_update" ON public.categories;
CREATE POLICY "categories_admin_update" ON public.categories FOR UPDATE
  TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "categories_admin_delete" ON public.categories;
CREATE POLICY "categories_admin_delete" ON public.categories FOR DELETE
  TO authenticated USING (public.is_admin());

-- LISTINGS
DROP POLICY IF EXISTS "listings_public_read" ON public.listings;
CREATE POLICY "listings_public_read" ON public.listings FOR SELECT
  TO anon, authenticated USING (
    status IN ('active','boosted','completed')
    OR user_id = auth.uid()
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "listings_owner_insert" ON public.listings;
CREATE POLICY "listings_owner_insert" ON public.listings FOR INSERT
  TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "listings_owner_update" ON public.listings;
CREATE POLICY "listings_owner_update" ON public.listings FOR UPDATE
  TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "listings_admin_update" ON public.listings;
CREATE POLICY "listings_admin_update" ON public.listings FOR UPDATE
  TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "listings_owner_delete" ON public.listings;
CREATE POLICY "listings_owner_delete" ON public.listings FOR DELETE
  TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "listings_admin_delete" ON public.listings;
CREATE POLICY "listings_admin_delete" ON public.listings FOR DELETE
  TO authenticated USING (public.is_admin());

-- FAVORITES
DROP POLICY IF EXISTS "favorites_owner_select" ON public.favorites;
CREATE POLICY "favorites_owner_select" ON public.favorites FOR SELECT
  TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "favorites_owner_insert" ON public.favorites;
CREATE POLICY "favorites_owner_insert" ON public.favorites FOR INSERT
  TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "favorites_owner_delete" ON public.favorites;
CREATE POLICY "favorites_owner_delete" ON public.favorites FOR DELETE
  TO authenticated USING (auth.uid() = user_id);

-- CONVERSATIONS
DROP POLICY IF EXISTS "conversations_participant_select" ON public.conversations;
CREATE POLICY "conversations_participant_select" ON public.conversations FOR SELECT
  TO authenticated USING (auth.uid() = buyer_id OR auth.uid() = seller_id OR public.is_admin());

DROP POLICY IF EXISTS "conversations_buyer_insert" ON public.conversations;
CREATE POLICY "conversations_buyer_insert" ON public.conversations FOR INSERT
  TO authenticated WITH CHECK (auth.uid() = buyer_id);

-- MESSAGES
DROP POLICY IF EXISTS "messages_participant_select" ON public.messages;
CREATE POLICY "messages_participant_select" ON public.messages FOR SELECT
  TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = messages.conversation_id
      AND (c.buyer_id = auth.uid() OR c.seller_id = auth.uid())
    ) OR public.is_admin()
  );

DROP POLICY IF EXISTS "messages_participant_insert" ON public.messages;
CREATE POLICY "messages_participant_insert" ON public.messages FOR INSERT
  TO authenticated WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = messages.conversation_id
      AND (c.buyer_id = auth.uid() OR c.seller_id = auth.uid())
    ) AND auth.uid() = sender_id
  );

DROP POLICY IF EXISTS "messages_sender_update" ON public.messages;
CREATE POLICY "messages_sender_update" ON public.messages FOR UPDATE
  TO authenticated USING (auth.uid() = sender_id) WITH CHECK (auth.uid() = sender_id);

DROP POLICY IF EXISTS "messages_sender_delete" ON public.messages;
CREATE POLICY "messages_sender_delete" ON public.messages FOR DELETE
  TO authenticated USING (auth.uid() = sender_id);

-- SITE SETTINGS
DROP POLICY IF EXISTS "settings_public_read" ON public.site_settings;
CREATE POLICY "settings_public_read" ON public.site_settings FOR SELECT
  TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "settings_admin_update" ON public.site_settings;
CREATE POLICY "settings_admin_update" ON public.site_settings FOR UPDATE
  TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- PROMOTIONS
DROP POLICY IF EXISTS "promotions_public_read" ON public.promotions;
CREATE POLICY "promotions_public_read" ON public.promotions FOR SELECT
  TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "promotions_admin_write" ON public.promotions;
CREATE POLICY "promotions_admin_write" ON public.promotions FOR INSERT
  TO authenticated WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "promotions_admin_update" ON public.promotions;
CREATE POLICY "promotions_admin_update" ON public.promotions FOR UPDATE
  TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "promotions_admin_delete" ON public.promotions;
CREATE POLICY "promotions_admin_delete" ON public.promotions FOR DELETE
  TO authenticated USING (public.is_admin());

-- LISTING PROMOTIONS
DROP POLICY IF EXISTS "listing_promotions_owner_select" ON public.listing_promotions;
CREATE POLICY "listing_promotions_owner_select" ON public.listing_promotions FOR SELECT
  TO authenticated USING (auth.uid() = user_id OR public.is_admin());

DROP POLICY IF EXISTS "listing_promotions_owner_insert" ON public.listing_promotions;
CREATE POLICY "listing_promotions_owner_insert" ON public.listing_promotions FOR INSERT
  TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "listing_promotions_admin_update" ON public.listing_promotions;
CREATE POLICY "listing_promotions_admin_update" ON public.listing_promotions FOR UPDATE
  TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "listing_promotions_admin_delete" ON public.listing_promotions;
CREATE POLICY "listing_promotions_admin_delete" ON public.listing_promotions FOR DELETE
  TO authenticated USING (public.is_admin());
