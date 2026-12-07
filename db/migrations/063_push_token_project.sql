-- 063_push_token_project.sql — токен помнит, из какого проекта RuStore выдан
--
-- Зачем: RuStore привязывает проект к паре «пакет + отпечаток подписи».
-- debug-сборка (ru.okiok.mobile.debug + debug-ключ) получает токен только от
-- debug-проекта, и отправить его prod-ключами нельзя — RuStore отвечает
-- 404 NOT_FOUND. Раньше сервер держал один проект на весь процесс, поэтому
-- debug на проде был бессилен: токен есть, а отправки нет.
--
-- Теперь в строке токена лежит проект, и сервер выбирает ключи по нему.

ALTER TABLE push_tokens
  ADD COLUMN IF NOT EXISTS project text;

-- Бэкфилл обязателен, а не косметика: токены, зарегистрированные до
-- миграции, отправлялись prod-ключами. NULL здесь означал бы DEFAULT_PROJECT,
-- то есть prod — и поведение осталось бы прежним. Явно проставляем, чтобы
-- выбор не зависел от значения флага RUSTORE_PUSH_DEBUG на момент чтения.
UPDATE push_tokens
   SET project = 'prod'
 WHERE project IS NULL;

-- Значение вне 'prod'/'debug' смысла не имеет: сервер всё равно отведёт
-- такое к основному проекту.
ALTER TABLE push_tokens
  DROP CONSTRAINT IF EXISTS push_tokens_project_check;

ALTER TABLE push_tokens
  ADD CONSTRAINT push_tokens_project_check
  CHECK (project IS NULL OR project IN ('prod','debug'));

COMMENT ON COLUMN push_tokens.project IS
  'Проект RuStore, выдавший токен: prod или debug. Определяет, какими ключами отправлять.';