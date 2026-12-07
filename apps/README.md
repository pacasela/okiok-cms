# OkiOk — Мобильное приложение и бэкенд

Мобильное приложение для доски объявлений с аукционами, историями продавцов и картой. Построено на React Native (Expo SDK 51) с Node.js бэкендом для WebSocket-связности и пуш-уведомлений.

## Структура проекта

```
board/
├── apps/
│   ├── mobile/                          # React Native Expo приложение
│   │   ├── App.js                       # Точка входа: Redux Provider + Navigation
│   │   ├── app.json                     # Конфигурация Expo
│   │   ├── eas.json                     # Конфигурация EAS Build
│   │   ├── babel.config.js              # Babel (preset-expo + reanimated plugin)
│   │   ├── metro.config.js              # Metro bundler config
│   │   ├── package.json                 # Зависимости приложения
│   │   ├── assets/                      # Иконки и сплеш-скрины
│   │   └── src/
│   │       ├── config.js                # URLs API и WebSocket
│   │       ├── navigation/
│   │       │   └── AppNavigator.js      # Stack + Tab навигация
│   │       ├── screens/
│   │       │   ├── FeedScreen.js        # Лента объявлений
│   │       │   ├── CategoriesScreen.js  # Категории
│   │       │   ├── MapScreen.js         # Карта объявлений
│   │       │   ├── CreateOfferScreen.js # Создание объявления
│   │       │   ├── ProfileScreen.js     # Профиль пользователя
│   │       │   ├── LoginScreen.js       # Вход
│   │       │   ├── RegisterScreen.js    # Регистрация
│   │       │   ├── StoriesScreen.js     # Просмотр историй
│   │       │   ├── AuctionDetailScreen.js   # Детали аукциона
│   │       │   └── ListingDetailScreen.js   # Детали объявления
│   │       ├── components/
│   │       │   ├── ListingCard.js       # Карточка объявления
│   │       │   ├── AuctionTimer.js      # Таймер обратного отсчёта
│   │       │   ├── StoriesCarousel.js   # Карусель историй
│   │       │   └── GlassCard.js         # Стеклянная карточка (UI)
│   │       ├── store/
│   │       │   ├── index.js             # Redux store
│   │       │   └── slices/
│   │       │       ├── authSlice.js     # Авторизация
│   │       │       ├── listingsSlice.js # Объявления
│   │       │       ├── auctionsSlice.js # Аукционы
│   │       │       ├── categoriesSlice.js # Категории
│   │       │       ├── storiesSlice.js  # Истории
│   │       │       └── uiSlice.js       # UI-состояние
│   │       ├── services/
│   │       │   ├── api.js               # Axios HTTP-клиент
│   │       │   ├── socket.js            # WebSocket-сервис
│   │       │   └── cache.js             # Локальный кэш (AsyncStorage)
│   │       └── theme/
│   │           ├── colors.js            # Палитра цветов
│   │           └── typography.js        # Типографика
│   │
│   └── mobile-backend/                  # Node.js бэкенд
│       ├── package.json
│       ├── .env.example                 # Шаблон переменных окружения
│       └── src/
│           ├── index.js                 # Express + HTTP сервер
│           ├── db.js                    # PostgreSQL пул соединений
│           ├── ws.js                    # WebSocket (аукционы в реальном времени)
│           └── push.js                  # Push-уведомления (заглушка)
│
├── server/                              # Основной API-сервер (okiok.ru)
├── db/                                  # SQL-миграции и схема БД
└── supabase/                            # Supabase конфигурация
```

## Технологии

### Мобильное приложение
- **React Native 0.74** + **Expo SDK 51**
- **React Navigation 6** — stack и tab навигация
- **Redux Toolkit** + **React Redux** — глобальное состояние
- **Axios** — HTTP-запросы к API
- **WebSocket** — аукционы в реальном времени
- **react-native-reanimated** — анимации
- **react-native-maps** — карта объявлений
- **expo-notifications** — пуш-уведомления
- **expo-image-picker** — выбор фото
- **expo-secure-store** и **AsyncStorage** — хранение токенов и кэша

### Бэкенд
- **Node.js** (ES modules)
- **Express 4** — HTTP-сервер и REST API
- **WebSocket (ws)** — реалтайм-аукционы
- **PostgreSQL** (pg) — база данных
- **jsonwebtoken** — JWT-авторизация
- **node-cron** — фоновые задачи

---

## Настройка и запуск

### 1. Бэкенд (mobile-backend)

#### Предварительные требования
- Node.js 18+
- PostgreSQL 14+

#### Установка

```bash
cd apps/mobile-backend
npm install
```

#### Настройка переменных окружения

```bash
cp .env.example .env
```

Отредактируйте `.env`:

```env
PORT=3022
DATABASE_URL=postgres://user:password@localhost:5432/board_main
JWT_SECRET=ваш_секретный_ключ
MAIN_API_URL=https://okiok.ru
CORS_ORIGIN=https://okiok.ru,http://localhost:3022
```

| Переменная | Описание |
|---|---|
| `PORT` | Порт HTTP-сервера (по умолчанию 3022) |
| `DATABASE_URL` | Строка подключения к PostgreSQL |
| `JWT_SECRET` | Секрет для подписи JWT-токенов |
| `MAIN_API_URL` | URL основного API (okiok.ru) — используется для проксирования ставок |
| `CORS_ORIGIN` | Разрешённые origins через запятую |

#### Запуск

```bash
# Development (с авто-перезапуском при изменениях)
npm run dev

# Production
npm start
```

Сервер запустится на `http://localhost:3022`. Health-check: `GET /api/health`.

WebSocket-эндпоинт: `ws://localhost:3022/ws?token=<jwt_token>`

---

### 2. Мобильное приложение (mobile)

#### Предварительные требования
- Node.js 18+
- npm или yarn
- Expo CLI (`npm install -g expo-cli`)
- EAS CLI (`npm install -g eas-cli`) — для сборки APK
- Android Studio с настроенным эмулятором или USB-подключённое устройство

#### Установка

```bash
cd apps/mobile
npm install
```

#### Настройка URL API

Конфигурация сервера задаётся в `app.json` → `expo.extra`:

```json
{
  "expo": {
    "extra": {
      "apiUrl": "https://okiok.ru/api",
      "wsUrl": "wss://okiok.ru/ws"
    }
  }
}
```

Для локальной разработки с бэкендом на `localhost:3022` измените на:

```json
{
  "apiUrl": "http://10.0.2.2:3022/api",
  "wsUrl": "ws://10.0.2.2:3022/ws"
}
```

> `10.0.2.2` — это адрес хоста из Android-эмулятора. Для физического устройства используйте IP вашего компьютера в локальной сети.

#### Запуск

```bash
# Запуск Expo dev-сервера
npm start

# Запуск на Android-эмуляторе
npm run android

# Запуск на веб (ограниченная функциональность)
npm run web
```

После запуска отсканируйте QR-код в приложении **Expo Go** на телефоне.

---

## Сборка APK через EAS Build

### Настройка EAS

1. Войдите в Expo-аккаунт:
```bash
npx eas login
```

2. Инициализируйте проект (если ещё не сделано):
```bash
npx eas init
```

3. Обновите `projectId` в `app.json` → `expo.extra.eas.projectId` (после `eas init` он будет подставлен автоматически).

### Профили сборки (eas.json)

| Профиль | Описание | Тип |
|---|---|---|
| `development` | Development-клиент для отладки | APK (internal) |
| `preview` | Тестовая сборка | APK |
| `production` | Финальная продакшн-сборка | APK |

### Сборка APK

```bash
# Превью-сборка (для тестирования)
npx eas build -p android --profile preview

# Продакшн-сборка
npx eas build -p android --profile production

# Или через npm-скрипт
npm run build:android
```

После сборки EAS предоставит ссылку для скачивания APK. Также можно скачать APK из личного кабинета Expo: https://expo.dev

### Локальная сборка (без EAS Cloud)

Если нужно собрать APK локально:

```bash
# Генерация android/ папки
npx expo prebuild -p android

# Сборка APK через Gradle
cd android
./gradlew assembleRelease

# APK будет в: android/app/build/outputs/apk/release/
```

---

## Переменные окружения — сводка

### mobile-backend (.env)

| Переменная | Значение по умолчанию | Описание |
|---|---|---|
| `PORT` | `3022` | Порт сервера |
| `DATABASE_URL` | — | URL PostgreSQL (обязательно) |
| `JWT_SECRET` | — | Секрет JWT (обязательно) |
| `MAIN_API_URL` | `https://okiok.ru` | Основной API |
| `CORS_ORIGIN` | `*` | Разрешённые домены |

### mobile (app.json → extra)

| Поле | Значение | Описание |
|---|---|---|
| `apiUrl` | `https://okiok.ru/api` | REST API endpoint |
| `wsUrl` | `wss://okiok.ru/ws` | WebSocket endpoint |
| `eas.projectId` | — | ID проекта Expo (нужен для EAS Build) |

---

## Протокол WebSocket

WebSocket-соединение используется для аукционов в реальном времени. Сервер принимает подключения на `/ws` с JWT-токеном в query-параметре.

### Подключение

```
ws://host:3022/ws?token=<jwt_token>
```

Токен верифицируется сервером при подключении. Невалидный или отсутствующий токен → отключение (401).

### Клиент → Сервер

| Тип | Описание | Поля |
|---|---|---|
| `ping` | Heartbeat-пакет (каждые 30 сек) | — |
| `subscribe_auction` | Подписка на аукцион | `auctionId: number` |
| `unsubscribe_auction` | Отписка от аукциона | `auctionId: number` |
| `place_bid` | Сделать ставку | `auctionId: number`, `amount: number` |

### Сервер → Клиент

| Тип | Описание | Поля |
|---|---|---|
| `pong` | Ответ на ping | — |
| `subscribed` | Подтверждение подписки | `auctionId: number` |
| `unsubscribed` | Подтверждение отписки | `auctionId: number` |
| `bid_update` | Новая ставка в аукционе | `auctionId: number`, `bid: { id, amount, userId, username, createdAt }` |
| `bid_placed` | Ставка принята | `auctionId: number`, `data: {...}` |
| `error` | Ошибка | `message: string` |

### Примеры сообщений

**Подписка на аукцион:**
```json
{ "type": "subscribe_auction", "auctionId": 42 }
```

**Сделать ставку:**
```json
{ "type": "place_bid", "auctionId": 42, "amount": 1500 }
```

**Обновление ставки (от сервера):**
```json
{
  "type": "bid_update",
  "auctionId": 42,
  "bid": {
    "id": 101,
    "amount": 1500,
    "userId": 7,
    "username": "user7",
    "createdAt": "2026-08-18T12:00:00Z"
  }
}
```

### Polling

Сервер опрашивает БД каждые 5 секунд для обнаружения новых ставок и рассылает `bid_update` всем подписчикам аукциона при изменениях.

### Автоматическое переподключение

Клиент (`src/services/socket.js`) автоматически переподключается при обрыве соединения с экспоненциальной задержкой (макс. 5 попыток, макс. 30 сек).

---

## Компоненты

### ListingCard
Карточка объявления в ленте. Поддерживает:
- Изображение с плейсхолдером
- Таймер аукциона (для типа `auction`)
- Бейдж «Продавец»
- Кнопки: избранное, комментарии, истории, купить/ставить

### AuctionTimer
Таймер обратного отсчёта для аукционов. Формат:
- `> 1 дня` → `2д 5ч 30м`
- `> 1 часа` → `3ч 15м 42с`
- `< 1 часа` → `45м 12с`
- Завершён → `Завершён` (серый цвет)

### StoriesCarousel
Горизонтальная карусель историй продавцов с:
- Кольцом-аватаром (фиолетовый для новых, синий — прочитанные)
- Бейджами LIVE и NEW
- Навигацией к экрану StoriesScreen

### GlassCard
Универсальная карточка со стеклянным эффектом (полупрозрачный фон, скруглённые углы, тонкая рамка).
