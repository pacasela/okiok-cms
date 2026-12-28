-- 121_push_tokens_support_project.sql
-- Push-токены support-приложения (ru.okiok.okiok_support) сохранялись с
-- project='support', но CHECK из миграции 063 разрешал только prod/debug,
-- поэтому вставка падала с "push_tokens_project_check". Расширяем список.
ALTER TABLE push_tokens DROP CONSTRAINT IF EXISTS push_tokens_project_check;
ALTER TABLE push_tokens
  ADD CONSTRAINT push_tokens_project_check
  CHECK (project IS NULL OR project IN ('prod', 'debug', 'support'));

COMMENT ON COLUMN push_tokens.project IS
  'Проект RuStore, выдавший токен: prod, debug или support. Недоступные значения не принимаются.';
