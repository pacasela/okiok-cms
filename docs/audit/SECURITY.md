# OkiOk CMS — Безопасность

> Статический анализ кода + состояние сервера на 2026-12-19. Уязвимости на production не эксплуатировались.

## Что реализовано хорошо (подтверждено в коде)

| Контроль | Доказательство |
| --- | --- |
| Fail-closed JWT | сервер не стартует без `JWT_SECRET` (`server/auth.js:8-13`) |
| Типизация токенов | session/email токены с `aud`/`type` разделены (`server/auth.js:38-99`) |
| httpOnly cookie | `server/auth.js:28-36` |
| Пароли | bcrypt (10 раундов), `server/routes/auth.js:219` |
| Rate limiting | антибрутфорс 20/15 мин на логин/регистрацию, 300/мин общий API (`server/app.js:157-195`) |
| trust proxy | только loopback — нельзя подделать X-Forwarded-* (`app.js:84-95`) |
| CORS | строгий allow-list, без wildcard (`app.js:197-240`) |
| Helmet + CSP | `app.js:97-155` |
| SQL-инъекции | параметризованные запросы повсеместно; найдено лишь 7 строковых интерполяций в шаблоны запросов (`uniboard.js:1191,1887`, `stories.js:843,846`, `companies.js:470`, `listings.js:488,1228`) — проанализированы: подставляются постоянные фрагменты SELECT/идентификаторы колонок (`col`), а не ввод пользователя |
| Загрузка файлов | allowlist/denylist расширений по каждому сегменту имени, проверка magic bytes, запрет SVG/исполняемых, 500 МБ лимит (`server/middleware.js:49-198`) |
| Раздача uploads | `nosniff`, CSP sandbox, `Content-Disposition: attachment` для не-медиа (`app.js:258-269`) |
| Вебхуки платежей | проверка провайдера и подписи T-Bank (`server/routes/payments.js:92-105`) |
| XSS-поверхность | `dangerouslySetInnerHTML` не используется; аналитика вставляется через `innerHTML` после `sanitizeAnalyticsHtml` (`src/components/AppLayout.tsx:116`) |

## Найденные риски

| # | Риск | Уровень | Где |
| --- | --- | --- | --- |
| 1 | SSH: вход root по паролю с коротким паролем (`Love0512`), тот же пароль у postgres-пользователя `board_user` | **Высокий (операционный)** | настройки сервера |
| 2 | Платёжный провайдер T-Bank включён с `test_mode = true` на production — возможны «оплаты» без реального списания / пополнение баланса без денег | **Высокий (финансовый)** | `payment_providers` |
| 3 | Уязвимые зависимости: `npm install` сообщил 2 critical, 2 high, 19 moderate | **Высокий** | `package-lock.json` (`npm audit` на сервере) |
| 4 | JWT хранится в localStorage (дополнительно к httpOnly cookie) — XSS может украсть токен | Средний | `src/lib/api.ts:10-15`, `src/lib/moduleRuntime.ts:77` |
| 5 | CSP содержит `script-src 'unsafe-inline'` | Средний | `server/app.js:115-120` |
| 6 | Аналитика/шаблоны админа вставляются как HTML (санитайзер — единственный барьер) | Средний | `AppLayout.tsx:116`, `site_templates`, `site_settings.analytics_*` |
| 7 | CSRF-токенов нет: защита опирается на SameSite=Lax + CORS | Низкий-средний | `server/auth.js:32` |
| 8 | Секреты в `.env` на диске; слабый пароль БД | Средний | `server/.env` |
| 9 | Нет централизованного логирования безопасности (только console в journald) | Низкий | весь backend |
| 10 | Nginx конфиг с `X-XSS-Protection` устаревшей директивой (иногда вредит) | Низкий | конфиг сервера |

## Проверка доступа к чужим объектам

- Большинство мутирующих роутов использует `req.user.id` в WHERE-условиях (`auth` middleware в `server/auth.js`), это правильный паттерн.
- Полная проверка всех ~511 endpoint на IDOR в рамках статического аудита не выполнялась (см. ограничения в README).

## Рекомендации по безопасности (не реализовывались)

1. Отключить вход root по паролю, перейти на ключи; сменить пароль `board_user`.
2. Перевести T-Bank из тестового режима в боевой до запуска реальных платежей.
3. Выполнить `npm audit fix` с проверкой ломающих изменений.
4. Перестать хранить токен в localStorage, оставить только httpOnly cookie.
5. Ввести CSRF-token или явную проверку Origin на мутирующих запросах.
