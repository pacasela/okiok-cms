# Runtime-модули OkiOk

Модуль — отдельный пакет, который подключается ядром без правки кода борды.

## Структура пакета

Архив для установки через админку должен содержать **module.json в корне**:

```
module.zip
  module.json
  backend/index.js        # optional: register(ctx)
  migrations/*.sql        # optional: свои таблицы
  public/frontend.js      # optional: браузерный ESM без сборки
  public/styles.css       # optional
```

На диске пакет распаковывается в `modules/<id>/`, где `<id>` берётся из `module.json`.

`module.json`:

```json
{
  "id": "example",
  "name": "Пример модуля",
  "version": "1.0.0",
  "description": "…",
  "backend": {
    "entry": "backend/index.js",
    "migrations": "migrations"
  },
  "frontend": {
    "publicDir": "public",
    "entry": "frontend.js",
    "css": ["styles.css"]
  }
}
```

Идентификатор: латинские строчные буквы, цифры, `-` и `_`, первый символ — буква или цифра.

## Установка через админ-панель

1. Открыть `Админ-панель → Системное → Модули` (`#/admin/modules`).
2. Нажать «Выбрать ZIP…» и выбрать архив пакета.
3. Нажать «Установить».

Сервер сам:

- проверяет ZIP (поддерживаются `store` и `deflate`, без шифрования и симлинков);
- отклоняет обходы каталогов, абсолютные пути, дубли путей и слишком большие архивы
  (до 20 МБ архив, до 50 МБ распаковано, до 300 файлов, до 10 МБ на файл);
- распаковывает в staging-каталог, затем атомарно переносит в `modules/<id>/`;
- создаёт/обновляет запись в `runtime_modules`;
- применяет `migrations/*.sql` одной транзакцией с журналом `module_migrations`;
- вызывает backend `register(ctx)` и монтирует API/ассеты в уже работающий сервер;
- возвращает frontend-манифест, после чего админка подгружает JS/CSS без перезагрузки страницы.

**Перезапуск сервера не требуется.** Установка доступна только администраторам.
Повторная установка того же `id` отклоняется с кодом 409 — сначала отключите/удалите пакет вручную.

## Что делает ядро

1. Находит все `modules/*/module.json` при старте.
2. Сохраняет/обновляет метаданные в `runtime_modules` (поле `enabled` не сбрасывается).
3. Применяет `migrations/*.sql` с журналом `module_migrations`.
4. Вызывает `register(ctx)` из backend entry и монтирует его роуты под
   `/api/<path>` и `/api/v1/<path>` с общим `apiLimiter`.
5. Раздаёт только `public/` по адресу `/modules/<id>/…`.
6. Отдаёт публичный список активных модулей через `GET /api/modules/active`.

Включение/выключение из админки действует сразу и на backend, и на frontend:
отключённый модуль перестаёт отвечать на свои API (404) и снимается с регистрации
в `window.OkiOk`.

## Backend контракт

```js
export default async function register(ctx) {
  // ctx: { pool, auth, adminOnly, asyncHandler, manifest, moduleDir, projectRoot }
  return {
    apiMounts: [
      ['/example', publicRouter],
      ['/example/admin', adminRouter]
    ]
  };
}
```

Админ-роутер обязан начинаться с `adminRouter.use(auth, adminOnly)`.

## Frontend контракт

`public/frontend.js` — обычный browser ESM без сборки и без bare imports.
До его загрузки ядро устанавливает `window.OkiOk`:

```js
const OkiOk = window.OkiOk;

OkiOk.registerModule({
  id: 'example',
  version: '1.0.0',
  slots: {
    'home.hero': HeroComponent,
    'home.afterCategories': BannerComponent,
    'shop.card.badge': BadgeComponent,
    'global.popup': PopupComponent
  },
  transforms: {
    'shops.feed': (items) => items
  },
  routes: [{ path: '/example', component: ExamplePage }],
  adminPages: [{ id: 'example-page', label: 'Пример', icon: 'Puzzle', component: ExampleAdmin }],
  onReady() {},
  onRoute() {}
});
```

Доступные точки расширения ядра:

| Точка | Где | Назначение |
| --- | --- | --- |
| `home.hero` | `HomePage` | Полная замена Hero. Слот передаёт `slot.setEmpty(true)`, если рекламы нет. |
| `home.afterCategories` | `HomePage` | Блок между каталогом и шопами. |
| `shop.card.badge` | карточка шопа | Значок продвижения. |
| `global.popup` | `AppLayout` | Всплывающие уведомления поверх интерфейса. |
| `shops.feed` | `HomePage` | Трансформация ленты шопов. |
| `routes` | `App` | Новые страницы. |
| `adminPages` | `AdminPage` / `AdminSidebar` | Новые разделы админки. |

Слот не создаёт контейнер: если все модули вызвали `slot.setEmpty(true)`,
соответствующая секция удаляется из DOM. Если модуль не загружен, работает
исходный контент ядра.

## API/modules

- `GET /api/modules/active` — публичный список включённых модулей и URL их ассетов.
- `GET /api/modules/admin` — adminOnly, список пакетов и состояние.
- `POST /api/modules/admin/install` — adminOnly, multipart-поле `file` с ZIP-архивом.
- `PATCH /api/modules/admin/:id` — adminOnly, `{ "enabled": true|false }`.

## Безопасность

- сервер раздаёт только `public/`, а не весь каталог модуля;
- все административные endpoint'ы используют существующие `auth` + `adminOnly`;
- ZIP проверяется по сигнатуре/CRC, path traversal, symlink, MIME, размеру и числу записей;
- пользовательские тексты и URL проверяются самим модулем на сервере;
- записи CMS-обновлений не перезаписывают `modules/**`.

Модуль — это доверенный код администратора: он может менять frontend и backend
борды. Загружайте архивы только из проверенных источников.
