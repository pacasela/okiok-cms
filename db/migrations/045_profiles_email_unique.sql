-- =========================================================
-- 045_profiles_email_unique.sql — unique e-mail on profiles
--
-- 001_create_schema.sql declared email as plain `text NOT NULL` with no
-- UNIQUE constraint, so two concurrent registrations could create two
-- accounts with the same address; login then always resolves to whichever
-- row Postgres returns first (account confusion / takeover risk).
--
-- The index is created only when no duplicates exist, so the migration
-- cannot brick a deploy on a database that already has them: duplicates
-- raise a NOTICE instead and the index is skipped for manual cleanup.
-- =========================================================

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public' AND indexname = 'profiles_email_unique'
  ) THEN
    RETURN; -- already applied
  END IF;

  IF EXISTS (
    SELECT 1
    FROM profiles p1
    JOIN profiles p2
      ON lower(p1.email) = lower(p2.email)
     AND p1.id <> p2.id
  ) THEN
    RAISE NOTICE '045: duplicate e-mails exist — unique index NOT created, clean up manually';
  ELSE
    CREATE UNIQUE INDEX profiles_email_unique ON profiles (lower(email));
  END IF;
END $$;
