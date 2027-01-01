# OkiOk — доска объявлений

Веб-приложение (SPA + REST API) для публикации и поиска объявлений: категории, профили, компании/магазины, чаты, избранное, продвижение, административная панель. Хранение данных — PostgreSQL.

**Текущая версия: 1.1.2** — что изменилось, см. [CHANGELOG.md](CHANGELOG.md).

Установка **полностью ручная**: интерактивного установщика нет. Все шаги описаны ниже.

## Быстрый старт

```bash
npm install
npm run setup   # создаст server/.env, применит миграции, загрузит seed и соберёт фронтенд
npm start
```

Или одной командой: `start.cmd` (Windows) / `./start.sh` (Linux/macOS) — скрипт сам установит зависимости, подготовит базу и запустит сервер на `http://localhost:3021/`.

`npm run setup` требует настроенный `DATABASE_URL` в `server/.env` (см. раздел 3). Если базы ещё нет, скрипт покажет точные шаги.

## 1. Требования

- **Node.js** 20.x или новее (`node -v`)
- **npm** 10.x или новее
- **PostgreSQL** 14+ (рекомендуется 16)
- **git** (для клонирования)
- Свободный порт `3021` (API/SPA) и доступ к БД на `localhost:5432`

> Вспомогательный бэкенд `apps/mobile-backend/` не обязателен для запуска веб-версии.

## 2. Клонирование

```bash
git clone <URL-репозитория> okiok
cd okiok
```

## 3. База данных PostgreSQL

Создайте пользователя и базу данных (выполните от имени суперпользователя `postgres`):

```bash
sudo -u postgres psql -c "CREATE USER board_user WITH PASSWORD 'замените_на_сложный_пароль';"
sudo -u postgres psql -c "CREATE DATABASE board_main OWNER board_user;"
sudo -u postgres psql -d board_main -c "GRANT ALL PRIVILEGES ON DATABASE board_main TO board_user;"
```

На Windows (psql в PATH) те же команды можно выполнить в `psql` от имени postgres.

## 4. Настройка окружения сервера

Скопируйте пример и заполните реальные значения:

```bash
cp server/.env.example server/.env
```

Обязательно задайте:

```env
PORT=3021
NODE_ENV=production
DATABASE_URL=postgres://board_user:замените_на_сложный_пароль@localhost:5432/board_main
JWT_SECRET=сгенерируйте_случайную_строку_не_менее_32_символов
```

Сгенерировать секрет можно командой:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Опционально (раскомментируйте при необходимости): `CORS_ORIGIN`, `UPLOAD_DIR`, `SMTP_*`, `COOKIE_SECURE`, `TELEGRAM_WEBHOOK_SECRET`, настройки push (RuStore/VAPID). Никогда не коммитьте `server/.env`.

Фронтенд (Vite) читает корневой `.env` / `.env.local`. Для локальной разработки обычно достаточно:

```env
VITE_API_URL=http://localhost:3021/api
```

Если файл отсутствует, фронтенд по умолчанию обращается к `/api` того же origin.

## 5. Установка зависимостей

```bash
npm install
```

## 6. Миграции базы данных

Применить все SQL-миграции (идемпотентно, повторный запуск безопасен):

```bash
npm run migrate
```

Скрипт создаёт служебную таблицу `schema_migrations` и применяет только новые файлы из `db/migrations/`.

## 7. Начальные данные (seed)

Загрузить справочники (настройки сайта, тарифы продвижения, категории):

```bash
npm run seed
```

Повторный запуск безопасен (`ON CONFLICT DO NOTHING`).

## 8. Создание администратора

После миграций и seed создайте учётную запись администратора. Сначала зарегистрируйте обычного пользователя через интерфейс (или вставьте строку в `profiles`), затем выдайте роль:

```sql
UPDATE profiles SET role = 'admin' WHERE email = 'your@email.example';
```

Либо одной командой (замените email и хеш пароля). Хеш можно получить так:

```bash
node -e "console.log(require('bcryptjs').hashSync('ВАШ_ПАРОЛЬ', 10))"
```

```sql
INSERT INTO profiles (email, password_hash, name, role, email_verified, balance)
VALUES ('admin@example.com', '<хеш_из_команды_выше>', 'Администратор', 'admin', true, 0)
ON CONFLICT (lower(email)) DO NOTHING;
```

## 9. Сборка фронтенда

```bash
npm run build
```

Результат попадает в `dist/`. Сервер Express отдаёт `dist/` как статику и делает SPA-fallback для не-API путей.

## 10. Запуск

Продакшен (один процесс, порт `3021`):

```bash
npm start
```

Откройте `http://localhost:3021`. Проверка API: `http://localhost:3021/api/categories`.

Режим разработки (два терминала):

```bash
# Терминал 1 — API
npm run dev:server

# Терминал 2 — Vite (порт 5173)
npm run dev
```

При разработке фронта укажите `VITE_API_URL=http://localhost:3021/api` в `.env.local`.

## 11. Проверка установки

```bash
npm run doctor
```

Скрипт проверяет наличие `.env`, подключение к БД, применённые миграции и структуру каталогов.

## 12. Загрузки (uploads)

Загруженные пользователями файлы сохраняются в `server/uploads/` (или в каталог из `UPLOAD_DIR`). Каталог создаётся автоматически. Убедитесь, что процесс Node имеет права на запись. Содержимое `server/uploads/` не должно попадать в систему контроля версий.

## 13. Структура проекта

```
okiok/
├── src/                 # Фронтенд (React + TypeScript + Vite)
│   ├── components/
│   ├── pages/
│   └── lib/
├── server/              # Бэкенд (Node.js + Express, ES-модули)
│   ├── index.js         # Точка входа
│   ├── app.js           # Express-приложение, API, WebSocket
│   ├── db.js            # pg.Pool
│   ├── migrate.js       # Применение миграций
│   ├── seed.js          # Seed-данные
│   ├── routes/          # Маршруты API
│   ├── uploads/         # Загрузки пользователей (не коммитить)
│   └── .env.example     # Шаблон конфигурации
├── db/
│   ├── migrations/      # SQL-миграции
│   └── seed/            # Seed SQL
├── public/              # Статика фронтенда (шрифты, иконки)
├── scripts/             # Утилиты (doctor.mjs, setup.mjs)
├── dist/                # Сборка фронтенда (генерируется, не коммитить)
├── package.json
└── README.md
```

## 14. Переменные окружения (сервер)

| Переменная | Обязательна | Описание |
|---|---|---|
| `PORT` | нет (3021) | Порт HTTP-сервера |
| `NODE_ENV` | нет | `production` / `development` |
| `DATABASE_URL` | да | Строка подключения PostgreSQL |
| `JWT_SECRET` | да | Секрет подписи JWT (случайная строка) |
| `PUBLIC_SITE_URL` | нет | Публичный адрес сайта для canonical/OG/sitemap (по умолчанию `https://okiok.ru`) |
| `CORS_ORIGIN` | нет | Список origin через запятую |
| `UPLOAD_DIR` | нет | Каталог загрузок (по умолчанию `server/uploads`) |
| `COOKIE_SECURE` | нет | `true` для HTTPS-only cookies |
| `SMTP_HOST/PORT/USER/PASS` | нет | SMTP для писем |
| `MAIL_FROM` | нет | Адрес отправителя |
| `TELEGRAM_WEBHOOK_SECRET` | нет | Секрет webhook Telegram |
| `ALLOW_TEST_PAYMENTS` | нет | Тестовые платежи (только не-production) |

## 15. Как обновиться (5 шагов)

```bash
pg_dump "$DATABASE_URL" > backup_$(date +%F).sql   # 1. копия базы (или своя строка подключения)
git pull --ff-only                                  # 2. свежий код; .env и uploads не трогаются
npm install && npm run build                        # 3. зависимости и сборка фронтенда
npm run migrate                                     # 4. новые миграции (идемпотентно)
sudo systemctl restart okiok                        # 5. перезапуск (или pm2 restart board-api)
```

Перед обновлением всегда делайте `pg_dump`: `.env` и `server/uploads/` в git не хранятся и при `git pull` не перезаписываются.

## 16. Резервное копирование

```bash
pg_dump "postgres://board_user:ПАРОЛЬ@localhost:5432/board_main" > backup_$(date +%F).sql
```

Восстановление:

```bash
psql "postgres://board_user:ПАРОЛЬ@localhost:5432/board_main" < backup_2026-01-01.sql
```

## 17. Безопасность при публикации

- Не публикуйте `server/.env`, `.env`, `ssh.env`, каталог `server/uploads/`, дампы БД и ключи.
- Смените `JWT_SECRET` и пароль БД на уникальные значения, не используйте примеры из `.env.example`.
- Роль `admin` выдавайте только доверенным учётным записям.
- Ограничьте доступ к порту БД (localhost) и включите UFW/firewall.
- Перед релизом выполните `npm audit` и устраните критичные уязвимости.

## 18. AI-функции (GigaChat)

AI-возможности работают через **GigaChat** и настраиваются только на сервере. Ключи не хранятся в репозитории и не передаются в веб-клиент или мобильные приложения.

Что использует GigaChat:
- **AI-помощник магазина в чате** — «Кабинет компании → AI-помощник» (доступен при активной услуге/пакете с `co_ai_bot`);
- **подбор категории** и **улучшение текста объявления** в форме подачи (`POST /api/ai/suggest-category`, `POST /api/ai/listing-text`);
- **черновик ответа оператора** в админ-поддержке (`POST /api/support/ai-draft`).

Как подключить свой ключ:
1. Получите **Authorization Key** (или `Client ID` + `Client Secret`) в личном кабинете GigaChat (Сбер).
2. Пропишите в `server/.env` один из вариантов:
```env
GIGA_AUTH_KEY=<ваш_Authorization_Key>
# или
GIGA_CLIENT_ID=<ваш_client_id>
GIGA_CLIENT_SECRET=<ваш_client_secret>
GIGA_MODEL=GigaChat-2
GIGA_SCOPE=GIGACHAT_API_PERS
```
`GIGA_SCOPE` зависит от типа ключа (`GIGACHAT_API_PERS` для физлиц, для корпоративного доступа — значение из кабинета).
3. Перезапустите CMS (`sudo systemctl restart okiok` или `pm2 restart board-api`). Сервер сам получает access token; если ключи не заданы, AI-функции отключаются, остальной сайт работает как обычно.

`server/.env` в git не коммитится. Для TLS к GigaChat в репозитории лежит публичный корневой сертификат `server/russian-trusted-root-ca.pem`.

## 19. Лицензия

Условия использования уточняются автором проекта.
