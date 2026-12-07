-- 038_features.sql
-- Video in listings, push notifications, auto-replies, comparison

-- ─── 1. Video support in listings ─────────────────────────────────────────────
ALTER TABLE listings ADD COLUMN IF NOT EXISTS video_url text DEFAULT '' NOT NULL;
-- video_url: external URL (YouTube/Vimeo) or uploaded file path

-- ─── 2. Push subscriptions ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  endpoint text NOT NULL,
  p256dh text DEFAULT '' NOT NULL,
  auth_key text DEFAULT '' NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT push_subscriptions_pkey PRIMARY KEY (id),
  CONSTRAINT push_subscriptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id),
  CONSTRAINT push_subscriptions_user_endpoint UNIQUE (user_id, endpoint)
);

-- ─── 3. Auto-reply templates ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS auto_replies (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  trigger text NOT NULL,
  response text NOT NULL,
  is_active boolean DEFAULT true NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT auto_replies_pkey PRIMARY KEY (id),
  CONSTRAINT auto_replies_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id)
);

-- ─── 4. Add vendor_pending to withdrawal_requests status check ────────────────
-- (if needed later for auto-payout tracking)
