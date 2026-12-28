# OkiOk CMS — Технологический стек

> Аудит от 2026-12-19. Источник: код в `C:\Users\home\Desktop\проекты\okiok\okiok-cms`, живая БД `board_main` на сервере 85.192.35.85 (только read-only запросы).
> Все технологии ниже подтверждены фактическим использованием в коде, а не только `package.json`.

## Сводная таблица

| Слой | Технология | Версия (факт.) | Подтверждение |
| --- | --- | --- | --- |
| Frontend | React | 18.3.1 | `package.json`, `src/main.tsx`, JSX по всему `src/` |
| Frontend | TypeScript | 5.5.x | `src/**/*.tsx`, `tsconfig.app.json` |
| Frontend | Vite | 5.4.21 (сборка на сервере) | `vite.config.ts`, лог `npm run build` |
| Frontend | Tailwind CSS | 3.4.x | `tailwind.config.js`, `postcss.config.js`, `src/index.css` |
| Frontend | framer-motion | 11.x | `src/components/create/CreateWizardUi.tsx:2` |
| Frontend | lucide-react | 0.344 | иконки во всех компонентах |
| Frontend | PWA (vite-plugin-pwa) | 1.3.0 | артефакты сборки `dist/sw.js`, `dist/manifest.webmanifest` |
| Backend | Node.js | 20.20.2 на сервере | `node -v` |
| Backend | Express | 4.22.x | `server/app.js:8` |
| Backend | JavaScript (ESM) | `"type": "module"` | `package.json:5`, ESM-импорты везде |
| БД | PostgreSQL | 16.16 | `psql --version` на сервере |
| Доступ к БД | `pg` (Pool), без ORM | 8.13.x | `server/db.js`, `pool.query(...)` повсюду |
| Авторизация | JWT HS256 + httpOnly cookie + таблица `sessions` | jsonwebtoken 9 | `server/auth.js:41-99`, `004_sessions.sql` |
| Пароли | bcryptjs | 2.4.3 | `server/routes/auth.js:219` (`bcrypt.hash(password, 10)`) |
| REST API | Express-роутеры под `/api` и `/api/v1` | — | `server/app.js:298-366` |
| WebSocket | `ws` | 8.21.x | `server/ws.js`, `server/app.js:13` |
| Загрузка файлов | multer (disk storage) | 2.5.x | `server/middleware.js:56-103` |
| Медиа | ffmpeg (внешний бинарь) | — | `server/media/transcode.js:35-89` |
| Изображения | sharp | 0.35 (devDeps) | объявлен в `package.json`; фактическое использование в серверном коде не подтверждено |
| Кэш | node-cache + nginx | 5.1.x | `server/cache.js` |
| Очереди | отсутствуют | — | нет bull/redis; отложенные задачи — таймеры (`server/expiryTimer.js`) и parser worker |
| Поиск | PostgreSQL trigram/fulltext + собственный «умный» поиск | — | `db/migrations/043_trgm_fulltext_indexes.sql`, `server/lib/search.js` |
| Почта | nodemailer (SMTP) | 10.6 | `server/mailer.js` |
| Push | web-push (VAPID), RuStore push, expo-server-sdk | — | `server/rustorePush.js`, `web-push` в `package.json`, `push_tokens` |
| Платежи | T-Bank (Tinkoff) виджет | — | `payment_providers` (tbank enabled, test_mode=true), `src/components/TbankPaymentForm.tsx` |
| Внешние API | Telegram Bot, MAX, VK ID | — | `site_settings.telegram_bot_token`, `server/max.js`, `server/vkId.js` |
| Сборка | `vite build` | — | `npm run build` → `dist/` |
| Деплой | nginx (reverse proxy, HTTPS) + systemd `okiok.service` | nginx 1.24 | фактическая конфигурация на сервере |
| Docker | не используется | — | docker-compose/Dockerfile в проекте отсутствуют |

## Не используется (важно для планирования)

- Нет ORM (Prisma/Sequelize/TypeORM) — только SQL вручную через `pg`.
- Нет Redis / кэша на сервере БД.
- Нет поискового движка (Elasticsearch/Meilisearch) — поиск на PostgreSQL.
- Нет S3-хранилища: файлы лежат на диске сервера (`server/uploads`, отдаются nginx → Express `/uploads`).
- Нет Docker/Kubernetes.
- Нет очереди сообщений: письма/push отправляются из того же процесса.

## Сборка и развёртывание

- `npm run build` — Vite собирает SPA в `dist/` (PWA-манифест и service worker генерируются).
- `npm start` = `node server/index.js`; Express отдаёт `dist/` как статику с SPA-fallback (`server/app.js:489-493`).
- На сервере: systemd-юнит `okiok.service`, nginx проксирует `https://okiok.ru` → `127.0.0.1:3021`.
- Миграции: `npm run migrate` (`server/migrate.js`), журнал в таблице `schema_migrations`.
