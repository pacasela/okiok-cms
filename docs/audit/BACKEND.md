# OkiOk CMS — Backend

## Точка входа и структура

```
server/
├── index.js          # запуск HTTP + WS
├── app.js            # Express-приложение, helmet/CORS/лимитеры, монтирование роутов, SPA-fallback
├── auth.js           # JWT, cookie, middleware auth/adminOnly/optionalAuth
├── db.js             # pg.Pool
├── middleware.js     # errorHandler, multer upload, sniffUploadedFile
├── ws.js             # WebSocket-сервер (/ws)
├── cache.js          # node-cache
├── mailer.js         # SMTP через nodemailer
├── sms.js            # SMS-провайдер
├── max.js / maxBot.js# интеграция MAX
├── vkId.js           # VK ID OAuth
├── rustorePush.js    # RuStore push
├── notifications.js  # создание уведомлений
├── payments.js       # биллинг/провайдеры
├── fees.js, balance.js, promos.js, delivery.js, shop-lifecycle.js, shopDomainsEnabled.js
├── broadcastService.js, expiryTimer.js, html-meta.js, errors.js, env.js
├── routes/           # 39 файлов роутеров (≈511 обработчиков)
├── lib/              # search.js, classification.js, scenario.js (+Shared-варианты для фронта)
├── media/            # transcode.js (ffmpeg)
├── modules/          # loader.js runtime-модулей
├── parser/           # worker.js парсера объявлений
├── scripts/, utils/
└── uploads/          # пользовательские файлы (не в git)
```

## Ключевые решения

- **Безопасность по умолчанию**: сервер отказывается стартовать без `JWT_SECRET` (`server/auth.js:8-13`), CORS — строгий allow-list с `credentials: true` (`app.js:197-240`), `trust proxy = loopback` (`app.js:84`).
- **Helmet CSP** включён с 'unsafe-inline' в script-src (обосновано комментарием `app.js:99-111`).
- **Двойное монтирование API** `/api` и `/api/v1` (`app.js:343-349`).
- **Раздача uploads** с `nosniff`, CSP sandbox и `Content-Disposition: attachment` для не-медиа (`app.js:258-269`).
- **SPA**: Express отдаёт `dist/` с immutable-кэшем ассетов и fallback на `index.html` (`app.js:489-493`).
- **SEO**: серверная подстановка meta в `index.html` для публичных путей (`server/html-meta.js`).

## Runtime-модули (`server/modules/loader.js`, `modules/`)

Полноценная система плагинов: `module.json`, свои миграции (`module_migrations`), backend `register(ctx)`, frontend ESM через `window.OkiOk`, установка ZIP из админки без перезапуска. Установлен модуль `ads` (UniBoard, 165 endpoint'ов). Документация: `modules/README.md`. В БД таблица `runtime_modules` на момент аудита пуста (модуль зарегистрирован при старте, строка могла не сохраняться до перезапуска — состояние проверять в UI «Менеджер модулей»).

## Интеграции

| Интеграция | Файлы | Статус |
| --- | --- | --- |
| Telegram Bot | `site_settings.telegram_bot_token`, `routes/forum.js`, `routes/max.js` | код есть |
| MAX | `server/max.js`, `maxBot.js`, `routes/max.js` (9 endpoints) | код есть |
| VK ID | `server/vkId.js`, `routes/auth.js` (`/vk/config`, `/vk/callback`) | код есть |
| SMTP-почта | `server/mailer.js`, `site_settings.smtp_*` | код есть, SMTP в БД не настроен |
| Push: web-push | `web-push`, `push_subscriptions` | VAPID-ключи на сервере не заданы (лог `[push] VAPID keys not set`) |
| Push: RuStore | `server/rustorePush.js` | код есть |
| Платежи T-Bank | `routes/payments.js`, `src/components/TbankPaymentForm.tsx` | включён, **test_mode = true** |
| Парсер | `server/parser/worker.js`, `routes/parser.js` | код есть |
| Видео-транскод | `server/media/transcode.js` (ffmpeg) | ffmpeg на сервере не установлен → видео отдаётся как есть |

## Фоновые задачи

- `expiryTimer.js` — периодический обход (каждый час) для истечения услуг/шопсов.
- Парсер: отдельный процесс `npm run parser` или ручной запуск.
- Отдельного job-планировщика (cron-таблицы) нет.

## Ограничения анализа

- Backend проверен статически + запуск на сервере подтверждён (служба active, API отвечает).
- Функциональная проверка каждого из ~511 endpoint не выполнялась.
