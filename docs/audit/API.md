# OkiOk CMS — Карта API

> Источник: `server/app.js` (монтирование), подсчёт обработчиков в `server/routes/*.js`, выборочная проверка путей.

## Архитектура API

- Каждый ресурс монтируется дважды: `/api/<ресурс>` (legacy) и `/api/v1/<ресурс>` (версионированный путь) — `server/app.js:290-348`.
- Базовый rate-limit на все API: 300 запросов/мин на IP (`apiLimiter`, `server/app.js:189-195`).
- `/auth` монтируется отдельно с двумя лимитерами: строгий антибрутфорс 20/15 мин для `/login`, `/register`, `/forgot-password`, `/reset-password`; обычный 120/мин для остальных (`server/app.js:356-366`).
- Тело JSON до 5 МБ; `rawBody` сохраняется для вебхуков (`server/app.js:242-249`).
- WebSocket `/ws` (handshake с JWT, `server/ws.js`).

## Монтирования (server/app.js:298-342)

`/categories, /forum, /team, /settings, /promotions, /classification, /listings (drafts, listings, media), /profiles, /favorites, /conversations, /notifications, /companies (+/:companyId/stories, /:companyId/posts), /admin (+/paid-services), /upload, /parser, /geography, /payments (+/webhook), /complaints, /broadcasts, /max, /reviews, /paid-services, /promos, /services, /operator, /push, /auto-replies, /export, /quick-messages, /templates, /updates, /modules` + `/auth`.

Плюс прямые маршруты в `app.js`: `/api/home-config` (GET/PUT), `/api/health`, SEO-роуты (`server/routes/seo.js`), uniboard `/uniboard-app/api` (модуль UniBoard).

## Объём API

| Файл | Обработчиков |
| --- | --- |
| `uniboard.js` | 165 |
| `admin.js` | 54 |
| `classification.js` | 28 |
| `companies.js` | 26 |
| `operator.js` | 22 |
| `userServices.js` | 20 |
| `stories.js` | 17 |
| `listings.js` | 15 |
| `auth.js` | 13 |
| `chats.js` | 12 |
| `templates.js` | 12 |
| `notifications.js` | 10 |
| `parser.js` | 10 |
| `max.js` | 9 |
| `forum.js` | 8 |
| `broadcasts.js` | 7 |
| `payments.js` | 6 |
| `categories.js` | 6 |
| `team.js` | 5 |
| `reviews.js`, `posts.js`, `modules.js`, `autoReplies.js` | 5 |
| `promotions.js`, `companyMembers.js`, `promos.js`, `favorites.js` | 4 |
| `drafts.js`, `push.js`, `paidServices.js`, `updates.js`, `complaints.js`, `settings.js`, `listingMedia.js` | 3 |
| `profiles.js`, `seo.js`, `export.js` | 2 |
| `geography.js`, `upload.js`, `quickMessages.js` | 1 |
| **Итого** | **≈ 511** |

## Ключевые endpoints с проверкой

### Auth (`/api/auth`, `server/routes/auth.js`)
- `POST /register` — регистрация; `email_verified = !requireEmailVerification`, при verified пишется `email_verified_at` (исправлено в ходе развёртывания).
- `POST /login`, `POST /logout`, `GET /me`
- `POST /verify-email`, `POST /resend-verification`, `POST /resend-code`
- `GET /vk/config`, `POST /vk/callback` (VK ID OAuth)
- `POST /forgot-password`, `POST /reset-password`
- `GET/POST/DELETE /push-token`

Авторизация: JWT в httpOnly cookie `token`; «Bearer»/cookie читаются middleware `server/auth.js`.

### Платежи (`/api/payments`)
- `GET /providers` — публичный список провайдеров (`payment_providers`).
- `GET /tbank-key` — terminal key для виджета T-Bank.
- `GET` истории транзакций, `POST /topup`, `POST /webhook/:provider` (подпись проверяется для tbank, `server/routes/payments.js:92-105`).

### Модуль объявлений (`/api/listings`)
CRUD объявлений, черновики, медиа, продвижение; поиск/фильтры через `LISTING_SELECT` + динамический SQL (`server/routes/listings.js:488`, `1228`).

### Админка (`/api/admin`)
54 обработчика: модерация объявлений/компаний, пользователи, настройки, статистика, шаблоны, парсер и т.д.

### UniBoard (`/uniboard-app/api`) — модуль `modules/ads`
165 обработчиков (реклама, кампании, слоты, поп-апы, продвижение магазинов).

## API без frontend-потребителей (кандидаты)

Поиск обращений в `src/lib/api.ts` к каждому backend-роутеру целиком сложен; достоверно подтверждённые случаи:
- `forum.js` (8 endpoints) — UI форума удалён из фронтенда в ходе эксплуатации (см. FEATURES), API осталось рабочим.
- `orders`/`cart`/`auctions`/`withdrawals` — таблицы и остатки API сохранились, но продукт их не использует (`server/app.js:65-67`).

## Frontend-запросы без backend

Не обнаружено явных обращений к несуществующим маршрутам: SPA-клиент (`src/lib/api.ts`) бьёт по путям, которые монтируются в `app.js`. Полная перекрёстная сверка 511 endpoint ↔ ~несколько сотен функций клиента в рамках статического аудита не выполнялась (см. README, ограничения).

## Валидация, транзакции, идемпотентность (общая оценка по коду)

- Валидация: ручная, по месту (`isValidEmail`, проверки длины пароля, UUID-касты и т.д.); единой схемы валидации (zod/joi) нет.
- Транзакции: используются в критичных местах (`BEGIN/COMMIT/ROLLBACK` в `auth.js` регистрации, `stories.js`, биллинга).
- Идемпотентность: вебхуки платежей проверяют провайдера и подпись; повторная запись оплаты защищается внешними ключами `payment_transactions`.
- Обработка ошибок: централизованный `errorHandler` (`server/middleware.js:9-42`) маппит коды Postgres (22P02, 23503, 23505, 23514) в понятные 400/409.
- Логирование: `console.error`/`console.log` в journald; структурированного логгера нет.
