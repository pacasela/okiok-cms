# TEST_RESULTS

## 2026-12-19

### Ручные smoke-проверки (production)

| Проверка | Команда | Результат |
| --- | --- | --- |
| Health API | `curl https://okiok.ru/api/health` | ✅ `{"status":"ok","version":"1.0.0","db":"up"}` |
| Категории API | `curl https://okiok.ru/api/categories` | ✅ JSON с категориями |
| HTTPS/HTTP2 | `curl -I https://okiok.ru` | ✅ HTTP/2 200 |
| HTTP → HTTPS | `curl -I http://okiok.ru` | ✅ 301 |
| Служба | `systemctl is-active okiok nginx postgresql` | ✅ active ×3 |
| Frontend build | `npm run build` | ✅ Vite + PWA, 55 precache-записей |
| Регистрация | `POST /api/auth/register` (curl) | ✅ токен + пользователь (тестовый пользователь удалён) |
| CSRF Origin, evil POST | `POST /api/auth/login` + `Origin: https://evil.example` | ✅ 403 |
| CSRF Origin, good POST | `POST /api/auth/login` + `Origin: https://okiok.ru` | ✅ 400 (дошло до роута) |
| CSRF Origin, no Origin | `POST /api/auth/login` | ✅ 400 (как раньше) |
| CSRF Origin, GET | `GET /api/categories` + evil Origin | ✅ 200 (не затронут) |
| Production audit | `npm audit --omit=dev` | ✅ 0 vulnerabilities |
| Cookie-only авторизация | регистрация → `GET /auth/me` только с cookie | ✅ 200 с пользователем; без cookie — 401 |
| Cookie-флаги | `set-cookie` при регистрации | ✅ `HttpOnly`, `Secure`, `SameSite=Lax` |
| Typecheck после правок 0.3 | `npm run typecheck` | ✅ без ошибок |
| TLS к Т-Банку | `https.request` к `securepay.tinkoff.ru` | ✅ после установки Russian Trusted Root CA (`NODE_EXTRA_CA_CERTS`) |
| Init платежа | `POST /api/payments/topup` (tbank, 10 ₽) | ✅ 200, банк вернул платёжную форму |
| Сквозная тестовая оплата | карта 4300 0000 0000 0777, 12/30, 111 | ✅ «Оплата прошла успешно», вебхук обработан |
| Зачисление | `payment_transactions` / `profiles.balance` | ✅ `paid`, 10.00 ₽ зачислено; упавшая ранее транзакция = `failed` |
| Уборка тестовых данных | DELETE | ✅ пользователь и транзакции удалены |
| Боевой терминал: Init | `POST /api/payments/topup` (10 ₽) | ✅ банк принял запрос, форма создана; реальная оплата НЕ проводилась |
| Боевой терминал: оплата реальной картой | — | ⏸ требуется владелец (настоящие деньги), рекомендуется 1 ₽ с последующим возвратом |
| Unit-тесты | `npm test` (node:test) | ✅ 20/20 pass: поиск, magic bytes загрузок, разделение JWT-аудиторий |
| Интеграционные тесты API | `INTEGRATION_DATABASE_URL=… npm test` на чистой БД | ✅ 29/29 pass: auth-цикл, 401 без cookie, IDOR объявлений, чаты (403 чужому), магазины (роли владелец/модератор/чужой), платёжный вебхук (подпись + идемпотентность), валидация |
| Миграции на чистую БД | `DATABASE_URL=…board_it npm run migrate` | ✅ все 103 миграции применены (включая перенумерованные 108–111) |
| Lint | `npm run lint` | ✅ 0 ошибок |
| Typecheck | `npm run typecheck` | ✅ 0 ошибок |
| VAPID | `GET /api/push/vapid-key` | ✅ публичный ключ отдаётся, лог `[push] Web Push VAPID configured` |
| Бэкап БД+uploads | `systemctl start okiok-backup.service` | ✅ dump 747 КБ + uploads 27 МБ, права 600, каталог 700 root |
| Восстановление бэкапа | `pg_restore` в `board_restore_test` | ✅ 97 таблиц, 57 категорий, 103 миграции, 9 профилей, 2 объявления |
| Таймер бэкапа | `systemctl list-timers` | ✅ `okiok-backup.timer` активен (ежедневно 03:30) |
| Структурированные логи | `journalctl -u okiok` | ✅ JSON: id, method, path, status, ms, ip |
| Lighthouse `/signin` (production) | browser.lighthouse | ✅ Accessibility 100, Best Practices 100, SEO 100, 0 failures |
| Lighthouse `/` (production) | browser.lighthouse | ✅ Accessibility 100, Best Practices 100, SEO 100, 0 failures |

### Автоматические тесты

Отсутствуют (в проекте нет тестового контура). Первый шаг ЭТАПА 1 — создать его.
