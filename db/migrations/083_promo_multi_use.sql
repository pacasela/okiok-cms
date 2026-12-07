-- M-15: promo_redemptions — один код может быть погашен пользователем несколько раз.
--
-- server/promos.js теперь сам считает лимит по max_uses_per_user и больше не
-- полагается на БД-ограничение UNIQUE(campaign_id, user_id), которое мешало
-- многоразовым промокодам. Уникальность заменяется обычным индексом для
-- поддержки запросов «все погашения пользователя в кампании».
--
-- Проверка на текущей БД: ограничение promo_redemptions_campaign_id_user_id_key
-- существует; операция идемпотентна (IF EXISTS / IF NOT EXISTS).
--
-- ROLLBACK:
--   DROP INDEX IF EXISTS public.idx_promo_redemptions_campaign_user;
--   ALTER TABLE public.promo_redemptions
--     ADD CONSTRAINT promo_redemptions_campaign_id_user_id_key
--     UNIQUE (campaign_id, user_id);

ALTER TABLE public.promo_redemptions
  DROP CONSTRAINT IF EXISTS promo_redemptions_campaign_id_user_id_key;

CREATE INDEX IF NOT EXISTS idx_promo_redemptions_campaign_user
  ON public.promo_redemptions (campaign_id, user_id);

COMMENT ON INDEX public.idx_promo_redemptions_campaign_user IS
  'M-15: лимит max_uses_per_user проверяется в коде (server/promos.js)';
