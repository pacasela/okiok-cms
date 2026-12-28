# OkiOk CMS — Frontend

## Структура

```
src/
├── components/        # 55+ компонентов (Header, ListingCard, ShopsViewer, TbankPaymentForm…)
│   ├── admin/         # ~20 компонентов админки
│   ├── company/       # кабинет компании
│   ├── create/        # мастер подачи объявления
│   ├── home/          # блоки главной
│   └── ui/            # базовая UI-библиотека
├── pages/             # 32 страницы
├── lib/               # api.ts, auth.tsx, router.ts, theme.tsx, okiokModules.tsx…
├── hooks/
├── index.css          # ~7800+ строк единого CSS
└── App.tsx            # маршрутизация (SPA, hash/history, ~500 строк)
```

## Маршруты (`src/App.tsx`, проверено grep по `path ===`/`matchRoute`)

```
/  /create  /signin  /signup  /forgot  /reset-password  /verify-email
/search  /category/:slug  /product/:slug  /edit/:id  /promote/:id
/contacts  /offer  /privacy  /user-agreement  /pricing  /rules
/dashboard/company  /notifications  /store/:userId  /company/edit  /company/:slug
/catalog  /stores  /shops  /company/join/:code
/messages  /messages/:id  /support  /support/:id
/payment-success  /payment-error  /auto-replies  /wallet  /operator
/admin  /admin/:section
```
(Форум `/forum`, `/forum/topic/:id` удалён из UI в ходе эксплуатации.)

## Страницы (`src/pages/`, 32 файла)

Ключевые: `HomePage`, `SearchPage`, `CatalogPage`, `ListingDetailPage` (в `src/pages` как… см. список), `CreateListingPage` (1371 строка), `DashboardPage` (2135), `AdminPage` (3354), `OperatorPanelPage` (1833), `CompanyEditPage` (1554), `MessagesPage`, `ChatPage`, `WalletPage`, `PricingPage`, `StoresPage`, `StorePage`, `ShopsPage`, `AuthPage`, `ResetPasswordPage` и др.

## API-клиент

- Единый клиент `src/lib/api.ts` (**2692 строки**) — вручную написанные функции `get/post/patch/del` на `fetch`.
- Токен хранится в памяти/localStorage (`src/lib/api.ts:10-15`, ключ `board_token`) **и** дублируется httpOnly-cookie сервера. Это удобно для WebSocket, но расширяет поверхность XSS-риска (см. SECURITY.md).
- Динамические импорты API в страницах (`await import('@/lib/api')`) встречаются десятки раз — код раздувается, но lazy-loading работает.

## Состояние приложения

- Без Redux/Zustand/React Query: контексты (`auth.tsx`, `theme.tsx`, `settings`) + локальные `useState`/`useEffect`.
- Кастомный роутер `src/lib/router.ts` (history API, `navigate`, `matchRoute`).
- Данные загружаются в каждом компоненте самостоятельно; кэширование ответов — точечное.

## Формы и валидация

- Валидация преимущественно на клиенте вручную + серверная повторная проверка.
- Мастер подачи объявления (`src/pages/CreateListingPage.tsx` + `src/components/create/`) — пошаговый wizard с предпросмотром, черновиками и проверкой полей.

## Дизайн-система

- Tailwind + огромный собственный `index.css` (~7800 строк) с CSS-переменными (`--primary`, `--card`, `--outline`) и классами `.ok-*`.
- Документация: `docs/DESIGN_SYSTEM.md`.
- Тёмная/светлая тема (`src/lib/theme.tsx`, `ThemeDialog`).

## Адаптивность / мобильная версия

- `MobileBottomNav`, `BottomNav`, медиа-блоки в `index.css` (breakpoints 1050, 760, 640, 480, 420, 370).
- PWA: установка на телефон, service worker (`vite-plugin-pwa`).
- В ходе эксплуатации исправлено переполнение панели действий мастера объявления на узких экранах (`.ok-wiz-actions`, `src/index.css`).

## Проблемные места

1. **Монолитные файлы**: `AdminPage.tsx` 3354 строки, `DashboardPage.tsx` 2135, `OperatorPanelPage.tsx` 1833, `api.ts` 2692.
2. **Дублирование**: карточки объявлений/шопсов реализованы в нескольких вариантах (`ListingCard`, `ShopPreviewCard`, `ShopStoreCard`, `ShopStoreCard` в viewer), повторяющиеся fetch-паттерны.
3. **`index.css` без модулей** — сложно удалять мёртвые стили (например, стили форума после удаления UI).
4. **`LegacyAny`**-типы (`type LegacyAny = any`) в AdminPage/DashboardPage снижают пользу TypeScript.
5. Часть элементов интерфейса — декоративные кнопки в админке, требующие проверки по факту (см. FEATURES.md).

## Что нельзя проверить статически

- Полное визуальное поведение на всех размерах экрана.
- Все 32 страницы в браузере под разными ролями (аудит без интерактивного прогона; см. README).
