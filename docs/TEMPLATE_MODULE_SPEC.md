# Шаблоны и модули — спецификация пакета (schemaVersion 1)

Документ описывает формат пакетов шаблонов/модулей для okiok.ru, правила их
установки через админ-панель и механику применения на сайте.

## 1. Что такое пакет

Пакет — это ZIP-архив, который админ загружает в раздел
**Админка → Системное → Шаблоны и модули**. Пакет НЕ содержит исполняемый
код: только CSS/токены/конфиги/ассеты. Это принципиальное ограничение
безопасности — произвольный JS из пакета не выполняется никогда.

Поддерживаются два типа пакетов (поле `type` в manifest):

- `template` — полный визуальный шаблон (тема CSS, токены, опционально
  конфиг главной и превью). В каждый момент времени активен максимум один
  шаблон.
- `module` — дополнение (например, набор ассетов или home-конфиг). Модули не
  переключают тему, но могут дать home-конфиг при активации с галочкой
  «применить home.json».

## 2. Структура архива

```
my-template.zip
└── my-template/            ← корень: либо manifest.json лежит в корне zip,
    ├── manifest.json          либо в единственной вложенной папке
    ├── theme.css              ← опционально, provides.themeCss
    ├── tokens.json            ← опционально, provides.tokens
    ├── home.json              ← опционально, provides.homeConfig
    ├── preview.png            ← опционально, provides.preview
    └── assets/                ← опционально, provides.assetsDir
        └── ...
```

Правила файлов:

- Максимум 300 файлов, общий размер архива до 20 МБ.
- Запрещены расширения: `.js .mjs .cjs .ts .tsx .jsx .php .sh .bash .exe
  .dll .so .ps1 .bat .cmd`.
- Разрешены: `.png .jpg .jpeg .webp .svg .gif .ico .woff .woff2 .css .json
  .webmanifest`.
- Запрещены пути с `..` и сегменты, начинающиеся с точки.
- `manifest.json` обязателен и валиден по схеме ниже.

## 3. manifest.json

```json
{
  "schemaVersion": 1,
  "id": "my-template",
  "name": "Мой шаблон",
  "version": "1.0.0",
  "type": "template",
  "description": "Краткое описание",
  "author": "Автор",
  "preview": "preview.png",
  "provides": {
    "themeCss": "theme.css",
    "tokens": "tokens.json",
    "homeConfig": "home.json",
    "layout": null,
    "assetsDir": "assets"
  }
}
```

Поля:

| Поле | Тип | Обязательно | Правила |
|---|---|---|---|
| `schemaVersion` | number | да | должно быть `1` |
| `id` | string | да | `[a-z0-9._-]+`, уникален, становится ключом в БД и папкой |
| `name` | string | да | непустое |
| `version` | string | да | непустое |
| `type` | string | да | `template` или `module` |
| `description`, `author` | string | нет | |
| `preview` | string | нет | путь внутри пакета |
| `provides.themeCss` | string | нет | путь к CSS шаблона |
| `provides.tokens` | string | нет | путь к JSON-токенам |
| `provides.homeConfig` | string | нет | путь к HomeConfig JSON |
| `provides.layout` | string | нет | зарезервировано |
| `provides.assetsDir` | string | нет | директория ассетов |

Все пути из `provides` проверяются на существование внутри пакета при
установке. Каждый файл из `provides` должен соответствовать разрешённым
расширениям.

## 4. theme.css и tokens.json

- `theme.css` подключается на сайт как дополнительный `<link>` только когда
  шаблон активен. В нём можно переопределять CSS-переменные и классы
  темы. Пример:

```css
html[data-template='my-template'] {
  --gold-500: 46 90 172;
  --gold-600: 36 74 142;
}
```

- `tokens.json` — произвольный JSON-токенов, доступный шаблону через
  manifest; используется как источник данных для ваших CSS-переменных
  (сам по себе не применяется ядром).

Активный шаблон помечается атрибутом `data-template="<id>"` на `<html>` и
инжектит `<link id="active-template-css">`.

## 5. home.json (HomeConfig)

Формат совпадает с конфигом конструктора главной:

```json
{
  "global": { "sectionSpacing": "mb-8 sm:mb-10", "buttonStyle": "gold", "sectionRadius": "rounded-3xl" },
  "modules": [
    {
      "id": "hero",
      "type": "hero",
      "enabled": true,
      "order": 0,
      "title": "Баннер",
      "settings": { "heroTitle": "Найдите всё, что нужно", "showCTA": true }
    }
  ]
}
```

Правила:

- `modules` — массив; `order` задаёт порядок; `enabled` включает модуль.
- При активации шаблона с галочкой «Применять home.json» содержимое
  записывается в таблицу `home_page_config` (id=1) и перезаписывает
  конфиг главной.
- Если `home_page_config` пуст, работают дефолтные модули из кода
  (`DEFAULT_CONFIG` в `HomePage.tsx`).

## 6. API (сервер)

| Метод | Путь | Права | Назначение |
|---|---|---|---|
| GET | `/api/templates/active` | публичный | активный шаблон + url файлов |
| GET | `/api/templates` | admin | список установленных |
| POST | `/api/templates/upload` | admin | multipart `file` → установка |
| POST | `/api/templates/:id/activate` | admin | активировать (`{applyHome:true}`) |
| POST | `/api/templates/:id/deactivate` | admin | выключить |
| DELETE | `/api/templates/:id` | admin | удалить (только неактивный) |
| GET | `/api/templates/:id/file?path=...` | публичный | чтение файла пакета |

## 7. Жизненный цикл в админке

1. Загрузить ZIP → валидация manifest → распаковка в
   `server/uploads/templates/<id>/` → запись в `site_templates`.
2. «Включить» → `is_active=true` (для `template` гасит остальные) → фронт
   подхватывает через `/api/templates/active`.
3. «Выключить» → сайт возвращается к системному шаблону (дефолту).
4. «Удалить» → только для неактивных пакетов.

Системный шаблон (дефолт) — текущее состояние кода; его нельзя удалить.
Вернуться к нему — выключить активный шаблон.

## 8. Ограничения уровня 1

- Нет произвольного JS в пакетах.
- Нет серверных хуков/миграций.
- Слоты применения: тема CSS, токены, home-конфиг, ассеты, превью.
- Расширение до уровня 2 (безопасные sandboxed-модульки) не входит в
  текущую версию.
