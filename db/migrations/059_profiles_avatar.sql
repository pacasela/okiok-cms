-- Migration 059: колонка profiles.avatar
--
-- Колонка была заложена в код, но миграция, создающая её, никогда не
-- была написана: profiles.avatar упоминается в трёх местах сервера —
--   profiles.js  SELECT ... avatar ... в GET /profiles/:id,
--   profiles.js  UPDATE ... avatar = $7 в PATCH /profiles/me,
--   profiles.js  RETURNING ... avatar,
-- но в 001_create_schema.sql её нет.
--
-- Из-за этого:
--   - GET /profiles/:id отдавал 500 на ЛЮБОЙ id, то есть витрина
--     продавца (/store/:userId) не работала вообще;
--   - PATCH /profiles/me падал при попытке загрузить аватар.
--
-- DEFAULT '' — как у соседних полей (business_logo, phone): пустая
-- строка вместо NULL, чтобы клиенту не приходилось различать
-- «аватара нет» и «аватар пустой».
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS avatar text DEFAULT '';

COMMENT ON COLUMN profiles.avatar IS
  'URL аватара пользователя; загружается через PATCH /profiles/me';