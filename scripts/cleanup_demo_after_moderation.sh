#!/bin/bash
# Очистка демо-данных OkiOk после модерации RuStore.
#
# Удаляет только демонстрационный контент:
#   - пользователей с email @demo.invalid;
#   - их объявления/товары (slug demo% или владелец @demo.invalid);
#   - их магазины (slug demo% или владелец @demo.invalid);
#   - связанные шопсы/истории, отзывы, избранное и т.п. (каскадом БД).
#
# НЕ трогает реальных пользователей, их объявления и историю администратора.
# Запуск:
#   bash scripts/cleanup_demo_after_moderation.sh --dry-run   # показать и откатить
#   bash scripts/cleanup_demo_after_moderation.sh --apply     # реально удалить
#
# Тестовые аккаунты RuStore удаляются отдельно (см. блок в конце файла) —
# только после завершения модерации и только если они больше не нужны.
set -euo pipefail

MODE="${1:---dry-run}"
if [[ "$MODE" != "--dry-run" && "$MODE" != "--apply" ]]; then
  echo "Использование: $0 [--dry-run|--apply]" >&2
  exit 2
fi

PSQL=(sudo -u postgres psql -d board_main -v ON_ERROR_STOP=1 -tA)
if [[ "$MODE" == "--dry-run" ]]; then
  END_SQL="ROLLBACK;"
  echo "=== DRY RUN: изменения будут отменены (ROLLBACK) ==="
else
  END_SQL="COMMIT;"
  echo "=== APPLY: удаление демо-данных (COMMIT) ==="
fi

"${PSQL[@]}" <<SQL
BEGIN;

SELECT 'before: demo_users=' || (SELECT count(*) FROM profiles WHERE email LIKE '%@demo.invalid')
  || ' demo_listings=' || (SELECT count(*) FROM listings WHERE slug ILIKE 'demo%' OR user_id IN (SELECT id FROM profiles WHERE email LIKE '%@demo.invalid'))
  || ' demo_companies=' || (SELECT count(*) FROM companies WHERE slug ILIKE 'demo%' OR user_id IN (SELECT id FROM profiles WHERE email LIKE '%@demo.invalid'))
  || ' listings_total=' || (SELECT count(*) FROM listings)
  || ' companies_total=' || (SELECT count(*) FROM companies)
  || ' profiles_total=' || (SELECT count(*) FROM profiles);

-- Сначала контент, затем пользователи. Каскады БД подчистят отзывы,
-- избранное, просмотры, шопсы, подписчиков, сессии и т.п.
DELETE FROM listings
 WHERE slug ILIKE 'demo%'
    OR user_id IN (SELECT id FROM profiles WHERE email LIKE '%@demo.invalid');

DELETE FROM companies
 WHERE slug ILIKE 'demo%'
    OR user_id IN (SELECT id FROM profiles WHERE email LIKE '%@demo.invalid');

DELETE FROM profiles WHERE email LIKE '%@demo.invalid';

SELECT 'after: demo_users=' || (SELECT count(*) FROM profiles WHERE email LIKE '%@demo.invalid')
  || ' demo_listings=' || (SELECT count(*) FROM listings WHERE slug ILIKE 'demo%' OR user_id IN (SELECT id FROM profiles WHERE email LIKE '%@demo.invalid'))
  || ' demo_companies=' || (SELECT count(*) FROM companies WHERE slug ILIKE 'demo%' OR user_id IN (SELECT id FROM profiles WHERE email LIKE '%@demo.invalid'))
  || ' listings_total=' || (SELECT count(*) FROM listings)
  || ' companies_total=' || (SELECT count(*) FROM companies)
  || ' profiles_total=' || (SELECT count(*) FROM profiles);

${END_SQL}
SQL

if [[ "$MODE" == "--apply" ]]; then
  echo
  echo "Готово. Тестовые аккаунты RuStore (удалить вручную, если больше не нужны):"
  echo "  DELETE FROM profiles WHERE email IN ('rustore.review@okiok.ru');"
  echo "  -- rustore.moderator@okiok.ru оставляйте, если он нужен как сотрудник поддержки."
fi
