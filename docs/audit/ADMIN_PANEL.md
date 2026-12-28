# OkiOk CMS — Административная панель

## Расположение

- `src/pages/AdminPage.tsx` (3354 строки) — контейнер разделов.
- `src/components/admin/` (~20 компонентов) + `src/components/admin/AdminSidebar.tsx`.
- Backend: `server/routes/admin.js` (54 обработчика), `server/routes/modules.js`, `server/routes/templates.js`, `server/routes/parser.js` и др.
- Доступ: `profiles.role = 'admin'` (middleware `adminOnly`), плюс гибкие роли `team_roles` (JSONB-права, включая `forum.moderate`) и записи `team_members`.

## Разделы (подтверждено по AdminSidebar.tsx и рендеру в AdminPage.tsx)

| Раздел | Ключ | Компонент | Что делает |
| --- | --- | --- | --- |
| Дашборд | `dashboard` | `AdminDashboard` | сводка |
| Статистика | `stats` | `AdminStats` | метрики |
| Объявления | `ads` | `AdminListings` | модерация объявлений |
| Категории | `categories` | `AdminCategories` | дерево категорий |
| Классификация | `classification` | `AdminClassification` | словари/фильтры |
| Компании | `companies` | `AdminCompanies` | управление магазинами |
| Модерация | `companies-mod` | (внутри компаний/модерации) | проверка компаний |
| Проверка компаний | `verification` | заявки `company_verification_requests` | верификация продавцов |
| Жалобы | `complaints` | `AdminReviewComplaintsTab` | разбор жалоб |
| Отзывы | `reviews` | `AdminReviewsTab` | управление отзывами |
| Шопсы | `stories` | `AdminStoriesTab` | модерация видео-витрин и связанных объявлений |
| Пользователи | `users` | `AdminUsers` | аккаунты |
| Форум | `forum` | `AdminForum` | (UI удалён в эксплуатации; API осталось) |
| Команда и роли | `team` | `AdminTeam` | staff-роли и права |
| Telegram / MAX | `telegram` / `max` | `AdminMaxPanel` | интеграции |
| Платёжные системы | `payments` | `AdminPaymentProviders` | провайдеры (5 шт.) |
| Платные услуги | `paid-services` | `AdminPaidServices` | 19 услуг с ценами |
| Домены магазинов | `domains` | `AdminDomainsQueue` | заявки на домены |
| Промокоды | `promos` | `AdminPromos` | кампании промокодов |
| Настройки | `settings` | `AdminSettings` | `site_settings` |
| Шаблоны и скрипты | `templates` | `AdminTemplatesPanel` | `site_templates` |
| Менеджер модулей | `modules` | `AdminModules` | установка ZIP-модулей без перезапуска |
| Магазин (обновления) | `store` | `AdminStorePanel` | каталог шаблонов/обновлений CMS |
| Конструктор | `home-builder` | `AdminHomeBuilderSection` | блоки главной (`home_page_config`) |
| Поддержка | `support` | `AdminSupport` | обращения |
| Парсер | `parser` | `AdminParserPage` | импорт объявлений |
| Регионы | `regions` | `AdminRegionsPage` | регионы/города |
| Быстрые ответы | `quick-replies` | `AdminQuickReplies` | шаблоны ответов |
| Рассылки | `broadcasts` | `AdminBroadcastsPanel` | push/уведомления |

## Оценка

- Панель очень широкая: она покрывает почти все подсистемы продукта (маркет, финансы, системные настройки).
- Слабые места: монолитный `AdminPage.tsx`; часть разделов реализована старыми компонентами (`LegacyAny`); права проверяются на сервере, но UI не скрывает недоступные разделы по granular-правам `team_roles` (кроме adminOnly-маршрутов).
- Раздел форума удалён из UI в ходе эксплуатации; API продолжает работать.
