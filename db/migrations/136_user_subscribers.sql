-- =========================================================
-- 136_user_subscribers.sql — подписки на пользователей
--
-- До этого подписаться можно было только на компанию
-- (company_subscribers). Для «+» на аватаре обычного продавца в
-- шопсах и для кнопки «Подписаться» в вебе нужна подписка на
-- профиль: кто (subscriber_id) на кого (creator_id) подписан.
--
-- Пара уникальна, повторная подписка идемпотентна. Подписаться
-- на себя нельзя (CHECK). При удалении любого из профилей записи
-- уходят каскадом.
-- =========================================================

BEGIN;

CREATE TABLE IF NOT EXISTS user_subscribers (
  subscriber_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  creator_id    uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (subscriber_id, creator_id),
  CONSTRAINT user_subscribers_no_self CHECK (subscriber_id <> creator_id)
);

CREATE INDEX IF NOT EXISTS idx_user_subscribers_creator
  ON user_subscribers (creator_id);

COMMIT;
