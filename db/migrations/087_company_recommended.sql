-- Признак «Рекомендуем» для витрин в блоке «Шопы».
-- Отделен от is_verified: верификация означает проверенные реквизиты,
-- рекомендация — решение администрации. Бейдж показывается только при
-- реально выставленном флаге.
ALTER TABLE public.companies
  ADD COLUMN IF NOT EXISTS is_recommended boolean NOT NULL DEFAULT false;
