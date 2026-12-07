-- 061_vk_id.sql — identity link for VK ID login
--
-- A VK ID session is itself a proof of identity, so a VK-sourced profile is
-- created already verified and must NOT be routed into the e-mail confirmation
-- flow. vk_id is the account key: it is the only field that can never collide
-- with an existing local account.
--
-- Deliberately NOT done here: matching a profile by e-mail. VK ID only returns
-- an e-mail when the user grants that scope, and when it does the address is not
-- proven to belong to the same human as an account already registered here --
-- auto-linking on that basis would be an account-takeover path. Linking is an
-- explicit, confirmed action from the profile cabinet instead.

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS vk_id text;

-- One VK account => one profile. Partial, because the vast majority of rows
-- (local sign-ups) have no vk_id and would all collide on NULL otherwise.
CREATE UNIQUE INDEX IF NOT EXISTS profiles_vk_id_unique
  ON profiles (vk_id)
  WHERE vk_id IS NOT NULL;

COMMENT ON COLUMN profiles.vk_id IS
  'VK ID account id. Unique when present; NULL for local sign-ups.';