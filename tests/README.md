# OkiOk — audit tests

Скрипты для проверки исправлений. Запускаются против **локального тестового**
сервера и тестовой БД (никаких production-данных).

## Подготовка

1. Поднять локальный PostgreSQL (в `.env` указать `DATABASE_URL` на тестовую БД).
2. В `server/.env` должны быть:
   ```
   DATABASE_URL=postgres://user:pass@127.0.0.1:5432/okiok_test
   JWT_SECRET=<любой длинный секрет>
   NODE_ENV=development
   PORT=3099
   ALLOW_TEST_PAYMENTS=true
   APP_URL=http://localhost:3099
   ```
3. Применить миграции и собрать фронтенд:
   ```
   npm install
   npm run migrate
   npm run build
   npm start
   ```

## Запуск

```
node tests/e2e_audit.mjs          # регистрация → объявление → фото → редактирование → удаление
node tests/scenarios_test.mjs     # профиль, избранное, чаты, жалобы, модерация, права, загрузка файлов
node tests/catalog_test.mjs       # каталог: категории (в т.ч. вложенные), цены, сортировка, пагинация
node tests/services_test.mjs      # платные услуги: списание баланса, нехватка средств
node tests/payments_test.mjs      # Т-Банк: подпись, сумма, повторный webhook, отмена
node tests/filter_roundtrip.mjs <categoryId>   # характеристики: сохранение/восстановление/очистка
node tests/ui_edit_test.mjs <categoryId>       # браузер: форма редактирования восстанавливает всё
node tests/feature_test.mjs       # блок «Рекомендуем» и смена статуса админом
node tests/shop_rotation_test.mjs # ротация «Шопов»: промо/обычные, дубли, истечение срока (всё в ROLLBACK)
```

`filter_roundtrip.mjs` и `ui_edit_test.mjs` требуют категорию с фильтрами
(в сиде фильтры есть у `building-doors`, `business-ready` и др. — но лучше
создать тестовую категорию с фильтрами number/select/multiselect/checkbox/range).

`ui_edit_test.mjs` требует установленный Chromium для puppeteer
(`npx puppeteer browsers install chrome`).
