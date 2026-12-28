# MAX-авторизация OkiOk

Вход, регистрация и привязка аккаунта через MAX-бота
[@id930704293251_bot](https://max.ru/id930704293251_bot).

Архитектура проекта не NestJS/Prisma, а **Express + PostgreSQL (`pg`)**, поэтому модуль
реализован в существующей структуре (`server/routes/max.js`, `server/maxAuth.js`,
миграция `db/migrations/112_max_auth.sql`) и переиспользует уже существующие
`profiles`, `sessions`, `max_accounts`, `notification_settings`.

## Как это работает

```
Клиент (сайт / Flutter)
  │  POST /api/max/auth/init { platform }
  │  ← { id, token, link, expires_at, ttl }
  │
  │  Пользователь открывает https://max.ru/<bot>?start=<token>
  ▼
MAX Bot API ── webhook ──► POST /api/max/webhook
                           (X-Max-Bot-Api-Secret, bot_started, payload=<token>)
                           сессия: pending → confirmed
Клиент
  │  GET /api/max/auth/status/:id   (опрос раз в 2 с)
  │  POST /api/max/auth/complete { id, token }
  ▼
OkiOk API: атомарно завершает сессию, создаёт/находит профиль
           и выдаёт обычную JWT-сессию (cookie для сайта, token в JSON для Flutter)
```

- В БД хранится только `SHA-256` от токена; сам токен живёт у клиента и в ссылке на бота.
- `MAX User ID` берётся только из проверенного webhook-события, никогда из запроса клиента.
- Один MAX-аккаунт может быть привязан только к одному профилю OkiOk
  (`max_accounts.max_user_id UNIQUE`).
- Новый пользователь создаётся с адресом `max_<user_id>@users.okiok.ru`
  (реальный e-mail не передаётся MAX; пользователь может изменить его в профиле).
- Автоматическое объединение аккаунтов по имени/телефону не выполняется.

## API

| Метод | Путь | Доступ | Описание |
| --- | --- | --- | --- |
| POST | `/api/max/auth/init` | публичный | Создать сессию входа через MAX |
| GET | `/api/max/auth/status/:id` | публичный | Статус сессии: `pending`, `confirmed`, `completed`, `expired` |
| POST | `/api/max/auth/complete` | публичный | Завершить вход и получить токен OkiOk |
| POST | `/api/max/auth/link/init` | авторизованный | Привязать MAX к текущему аккаунту |
| DELETE | `/api/max/auth/link` | авторизованный | Отвязать MAX |
| POST | `/api/max/webhook` | MAX | События бота (проверка секрета) |

Старые методы `/api/max/link`, `/api/max/unlink`, `/api/max/link-status`,
`/api/max/settings` сохранены.

Ограничения: 20 запросов в минуту на IP для `/auth/*`, TTL сессии 300 секунд
(`MAX_AUTH_TOKEN_TTL`), токен одноразовый (атомарный `UPDATE ... WHERE status =
'confirmed'`), повторная доставка webhook отбрасывается по ключу события.

## Переменные окружения (server/.env)

```dotenv
# Бот MAX (токен можно хранить здесь или в админке: site_settings.max_bot_token)
MAX_BOT_TOKEN=
MAX_BOT_USERNAME=id930704293251_bot
# Секрет webhook: только A-Z a-z 0-9 и дефис, 5–256 символов
MAX_WEBHOOK_SECRET=
# Публичный HTTPS-адрес webhook (порт 443)
MAX_WEBHOOK_URL=https://okiok.ru/api/max/webhook
MAX_AUTH_TOKEN_TTL=300
```

Сгенерировать секрет:

```bash
openssl rand -hex 32
```

## Настройка Webhook MAX

1. Разверните сервер OkiOk с этим модулем (эндпоинт `https://okiok.ru/api/max/webhook`
   должен отвечать `200`).
2. Остановите long polling бота (если запущен) — webhook и polling несовместимы.
3. Подпишите Webhook на события бота:

```bash
curl -X POST "https://platform-api2.max.ru/subscriptions" \
  -H "Authorization: $MAX_BOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://okiok.ru/api/max/webhook",
    "update_types": ["bot_started"],
    "secret": "'"$MAX_WEBHOOK_SECRET"'"
  }'
```

Проверить подписку: `GET /subscriptions`, удалить: `DELETE /subscriptions`.

Требования MAX к endpoint: HTTPS, порт 443, сертификат доверенного ЦС (в том числе
Минцифры), ответ HTTP 200 за 30 секунд.

## Клиенты

- **Сайт**: на странице входа кнопка «Войти через MAX» — QR-код и ссылка на бота
  (на смартфоне сразу открывается MAX), автоматический опрос статуса.
- **Flutter**: кнопка «Войти через MAX» на экране входа открывает MAX через
  `url_launcher` и опрашивает статус; после подтверждения сессия сохраняется в
  `SharedPreferences`. Привязка/отвязка MAX — в кабинете → «Профиль».

## Проверка

1. Новый пользователь: «Войти через MAX» → старт бота → вход выполнен, создан профиль.
2. Повторный вход того же MAX-аккаунта → тот же профиль (без дубликата).
3. Истёкший токен (> TTL) → `expired`, повторить вход.
4. Повторный `/complete` с тем же токеном → `410`.
5. Webhook без секрета / с неверным секретом → `403`.
6. Попытка привязать MAX, уже привязанный к другому профилю → `409`.
7. Одновременный вход с сайта и Flutter → два независимых опроса, оба получают сессию.
8. Существующая авторизация по e-mail/паролю продолжает работать.
