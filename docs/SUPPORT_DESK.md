# Support desk API (OkiOk Support mobile staff app)

Мобильное приложение OkiOk Support работает поверх существующей подсистемы
поддержки CMS: обращения остаются строками `conversations` с
`is_support = true`, сообщения — строками `messages`, вложения —
`attachments`. Новых параллельных таблиц пользователей, объявлений или
платежей не создаётся.

## Роли и права

Роли в `profiles.role`: `user`, `business`, `operator`, `senior_operator`,
`admin` (миграция `113_support_desk.sql` добавляет `senior_operator`).

Granular-права определяются в `server/permissions.js`:

```
tickets.view_all, tickets.assign, tickets.transfer, tickets.priority,
tickets.close, tickets.internal_note,
users.view, users.message, users.ban, users.manage,
listings.view, listings.moderate, listings.delete,
payments.view, payments.manual,
admin_requests.create, admin_requests.review,
moderation.view, moderation.act,
staff.manage, staff.stats, audit.view
```

- Ролевые значения по умолчанию задаются на сервере.
- Индивидуальные grants/revokes хранятся в `staff_permission_overrides`.
- Каждый привилегированный маршрут проверяет право middleware
  `requirePermission(...)`; клиент не является источником истины.

## Изменения базы данных (миграция 113)

```sql
profiles.role  CHECK (... 'senior_operator')
conversations  ticket_status CHECK (+ new, in_progress, waiting_user,
                                     waiting_admin, resolved)
conversations  + due_at, first_response_at, last_staff_reply_at,
                 resolved_at, closed_at, reopened_count
messages       + is_internal boolean NOT NULL DEFAULT false
staff_permission_overrides (profile_id PK, grants jsonb, revokes jsonb,
                            updated_by, updated_at)
staff_audit_log (id bigserial, actor_id, actor_role, action, entity_type,
                 entity_id, details jsonb, ip, created_at)
admin_requests (id uuid PK, ticket_id, action_type, target_user_id,
                payment_id, amount, direction, params jsonb, reason, status,
                requested_by, reviewed_by, reviewed_at, review_comment,
                executed_at, execution_result jsonb, idempotency_key UNIQUE,
                created_at, updated_at)
```

Индексы: очередь по статусу/назначению/приоритету/SLA, аудит по актору,
сущности и дате, запросы по статусу/тикету/инициатору.
Уникальный частичный индекс `order_transactions(reference) WHERE
reference LIKE 'admin_request:%'` защищает от двойного движения денег.

## Новые API

Все маршруты доступны под `/api/...` и `/api/v1/...`, требуют Bearer-JWT
сотрудника (`auth` + `supportAgent`).

### `/support`

| Метод | Путь | Назначение |
|---|---|---|
| GET | `/me` | профиль сотрудника, роль, эффективные права |
| GET | `/meta` | справочники статусов/приоритетов/категорий/SLA |
| GET | `/dashboard` | счётчики очереди и статистика за день |
| GET | `/tickets` | очередь: status, priority, assigned, category, q, overdue, urgent, from, to, sort, page |
| GET | `/tickets/:id` | карточка: тикет, запросы, история, объявление, статистика пользователя |
| POST | `/tickets` | создать обращение от имени пользователя (multipart/file) |
| PATCH | `/tickets/:id` | статус, приоритет, категория, назначение (с правами и аудитом) |
| POST | `/tickets/:id/notes` | внутренняя заметка + приватное вложение |
| GET | `/attachments/:id` | приватное вложение сотрудникам (вне публичного `/uploads`) |
| GET | `/users/search` | поиск по ID/телефону/email/имени/логину |
| GET | `/users/:id/overview` | карточка 360° |
| GET | `/users/:id/finance` | балансы, платежи, проводки, услуги, промокоды |
| GET | `/users/:id/tickets` | обращения пользователя |
| GET | `/users/:id/listings` | объявления пользователя |
| GET | `/listings` | поиск объявлений |
| GET | `/listings/:id` | карточка + история модерации + жалобы |
| PATCH | `/listings/:id` | редактирование title/description/price |
| POST | `/listings/:id/status` | active / pending / blocked / rejected |
| DELETE | `/listings/:id` | удаление (право `listings.delete`) |
| GET | `/payments` | поиск платежей |
| GET | `/payments/:id` | платёж + проводки + запросы |
| POST | `/payments/:id/refund` | возврат (право `payments.manual`) |
| GET | `/staff` | сотрудники и их нагрузка |
| PATCH | `/staff/:id` | роль и grants/revokes (право `staff.manage`) |
| GET | `/staff/stats` | статистика операторов (право `staff.stats`) |
| GET | `/audit` | журнал действий (право `audit.view`) |

### `/admin-requests`

| Метод | Путь | Назначение |
|---|---|---|
| GET | `/` | список (status, ticket_id, mine, action_type, page) |
| POST | `/` | создать запрос (Idempotency-Key) |
| GET | `/:id` | детали |
| POST | `/:id/approve` | одобрить и выполнить (право `admin_requests.review`) |
| POST | `/:id/reject` | отклонить с причиной |

### Изменения существующих маршрутов (`/conversations`)

- Пользовательские запросы сообщений/списков больше не возвращают
  `is_internal = true`; сотрудники видят заметки.
- Ответ сотрудника выставляет `first_response_at`, `last_staff_reply_at`,
  статус `waiting_user`; ответ пользователя возвращает тикет в работу и
  сбрасывает `resolved_at/closed_at`.
- Смена статуса поддерживает полный жизненный цикл и ведёт timestamps.
- Смена приоритета пересчитывает SLA `due_at`.
- Назначение переводит новый тикет в `in_progress`.

## Жизненный цикл административного запроса

1. Оператор открывает обращение → «Запрос администратору».
2. Заполняет тип действия, причину, пользователя/платёж/сумму.
3. Сервер перепроверяет тикет и сущности и создаёт запрос `pending`
   (уникальный `idempotency_key`).
4. В тикет пишется внутренняя заметка, администраторы получают уведомление
   (WS + push).
5. Администратор открывает запрос, видит данные и историю.
6. `approve` атомарно переводит `pending → executing`; при `reject`
   запрос закрывается с обязательной причиной.
7. Выполнение идёт только через существующие механизмы:
   `refundPayment()` для возврата платежа, `adjustBalance()` для
   начисления/списания, явное обновление флага блокировки для разблокировки.
8. Результат сохраняется в `admin_requests.execution_result`, пишется в
   историю тикета, уведомляется инициатор.

Гарантии:
- нельзя выполнить операцию без явного одобрения администратора;
- повторное одобрение невозможно (статус уже не `pending`);
- уникальный ledger-reference `admin_request:<id>` и `refund:<paymentId>`
  исключают двойное движение денег;
- фиксируются инициатор, согласовавший, сумма, причина, результат;
- отклонение всегда с объяснением;
- действия записываются в `staff_audit_log`.

## Приватность внутренних заметок

- `messages.is_internal = true` скрыто из всех пользовательских выборок
  (`/conversations`, `/conversations/:id`, `/conversations/:id/messages`,
  `read`).
- Вложения внутренних заметок хранятся вне публичного каталога
  `server/uploads` (`support-private/`) и отдаются только через
  `/api/support/attachments/:id` после проверки прав.
- Вебхуки/WS не рассылают внутренние заметки в комнату диалога.

## Аудит

`staff_audit_log` наполняется при: создании тикета, назначении/снятии,
смене статуса/приоритета/категории, внутренних заметках, модерации
объявлений, изменении их статуса и полей, возвратах, создании/одобрении/
отклонении запросов, изменении ролей и прав сотрудников.
Администраторы читают журнал через `GET /api/support/audit`.

## Файлы

```
db/migrations/113_support_desk.sql
server/permissions.js
server/audit.js
server/supportUtils.js
server/adminRequests.js
server/routes/support.js
server/routes/adminRequests.js
server/auth.js                    (supportAgent: senior_operator)
server/ws.js                      (роль в подписке на тикет)
server/notifications.js           (рассылка сотрудникам)
server/routes/chats.js            (приватность заметок, жизненный цикл)
server/routes/operator.js         (роли сотрудников)
server/routes/admin.js            (валидация роли)
server/routes/listings.js         (старший оператор = модератор)
server/app.js                     (монтирование роутеров)
tests/support-permissions.test.js
tests/support-utils.test.js
tests/admin-request-payload.test.js
```

## Развёртывание

```bash
npm install
npm run migrate        # применит 113_support_desk.sql
npm test               # unit-тесты
npm start              # перезапуск API
```

После миграции выдать роли сотрудникам:

```sql
UPDATE profiles SET role = 'senior_operator' WHERE email = '...';
```

## Тестирование

```
npm test → 36 pass, 0 fail, 9 skipped (интеграционные без PostgreSQL)
```

Новые unit-тесты покрывают ролевые права, SLA/номер тикета, видимость
обращений и валидацию административных запросов.

## Оставшиеся задачи

- Интеграционные тесты на живой PostgreSQL (`INTEGRATION_DATABASE_URL`) и
  проверка миграции на реальной БД не выполнялись в этом окружении.
- Фоновые push на Android требуют настроенного RuStore Push для пакета
  мобильного приложения.
