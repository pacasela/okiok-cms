# OkiOk CMS — База данных

> Проверено по живой production-БД `board_main` (только чтение, `information_schema`/`pg_catalog`) на 2026-12-19.

## Фактические показатели

| Показатель | Значение |
| --- | --- |
| Таблиц в `public` | **97** |
| Индексов | **387** |
| Внешних ключей | **162** |
| Применённых миграций (`schema_migrations`) | **103** |
| Категорий | 57 |
| Объявлений (`listings`) | active: 1, pending: 1 |
| Пользователей | business: 8, admin: 1 |

Миграции: `db/migrations/001_create_schema.sql` … `111_video_transcode.sql` (исторические дубли номеров 012/057/058/066 — перенумерованы при развёртывании в 108–111; см. README корня проекта).

## Полный список таблиц (97)

```
ad_campaigns, ad_event_dedup, ad_events, ad_popups, ad_shop_promotions, ad_slots,
admin_notification_settings, attachments, auction_settings, auction_transactions, auctions,
auto_replies, bids, birthday_bonuses, broadcast_recipients, broadcasts, cart_items,
catalog_dict_items, catalog_dicts, categories, category_filters, category_photo_rules,
cities, companies, company_analytics_daily, company_boosts, company_categories,
company_domain_requests, company_domains, company_invites, company_members, company_posts,
company_service_orders, company_shop_promotions, company_shop_rotation, company_stories,
company_subscribers, company_verification_requests, complaints, conversations,
dispute_timers, disputes, favorites, forum_categories, forum_posts, forum_topics,
global_notification_settings, home_page_config, imported_listings, listing_drafts,
listing_filter_values, listing_limits, listing_media, listing_moderation_events,
listing_promotions, listing_sensitive_values, listing_views, listings, max_accounts,
messages, module_migrations, notification_settings, notifications, order_transactions,
orders, paid_services, parser_commands, parser_logs, parser_settings, payment_providers,
payment_transactions, profiles, promo_campaigns, promo_redemptions, promotions,
publication_scenarios, push_subscriptions, push_tokens, quick_messages, rating_aggregates,
regions, review_complaints, reviews, runtime_modules, schema_migrations, sessions,
site_settings, site_templates, story_likes, story_replies, story_views, team_members,
team_roles, user_service_orders, user_stories, video_transcode_jobs, withdrawal_requests
```

## Основные сущности и связи

### Пользователи и доступ
- `profiles` (32 колонки) — аккаунты: `email`, `password_hash`, `role` (`user`/`business`/`admin`/`operator`), `balance`, `held_amount`, `email_verified`, `birthday`, `vk_id`.
- `sessions` — серверные сессии по JWT-токену (миграция `004_sessions.sql`).
- `team_roles` / `team_members` — гибкие роли персонала с JSONB-правами (`069_forum_and_roles.sql`).
- `profiles` → `companies` (владелец магазина), `company_members` (сотрудники магазина).

### Объявления
- `listings` (36 колонок) — частные объявления и товары магазинов в одной таблице; связь с магазином через `company_id` (`084_listings_company_category.sql`).
- `listing_media`, `listing_filter_values`, `listing_sensitive_values`, `listing_drafts`, `listing_views`, `listing_promotions`, `listing_limits`, `listing_moderation_events`.
- `categories` (57), `category_filters`, `catalog_dicts`, `catalog_dict_items` — дерево категорий и динамические фильтры.

### Магазины
- `companies` (34 колонки), `company_domains`, `company_categories`, `company_verification_requests`, `company_service_orders`, `company_boosts`, `company_subscribers`, `company_stories`, `company_posts`, `company_analytics_daily`.

### Шопсы (видео-витрины)
- `user_stories`, `company_stories`, `story_likes`, `story_replies`, `story_views` (`017_user_stories.sql`, `026_story_likes_replies.sql`).

### Чаты
- `conversations` (15 колонок), `messages`, `attachments`, `quick_messages`, `auto_replies`.

### Модерация и репутация
- `reviews`, `rating_aggregates`, `review_complaints`, `complaints`, `disputes`, `dispute_timers`.

### Монетизация
- `payment_providers` (5 провайдеров: yoomoney, yookassa, robokassa, lava, **tbank=enabled**), `payment_transactions`, `paid_services` (19 услуг), `user_service_orders`, `company_service_orders`, `promotions`, `promo_campaigns`, `promo_redemptions`, `birthday_bonuses`, `withdrawal_requests`, `auctions`, `bids`.

### Уведомления и интеграции
- `notifications`, `notification_settings`, `global_notification_settings`, `admin_notification_settings`, `push_subscriptions`, `push_tokens`, `max_accounts`, `broadcasts`, `broadcast_recipients`.

### Контент и настройки
- `site_settings` (38 колонок — почти вся конфигурация сайта в одной строке), `home_page_config`, `site_templates`, `publication_scenarios`, `forum_categories/topics/posts`, `regions`, `cities`.

### Модули и парсер
- `runtime_modules`, `module_migrations` — менеджер runtime-модулей; `parser_settings`, `parser_logs`, `parser_commands`, `imported_listings`; `video_transcode_jobs`.

## Частные объявления и товары магазинов: разделены ли технически?

**Нет, они в одной таблице `listings`.** Различие — через `company_id` (NULL = частное объявление) и роль владельца. Это осознанное решение: единый поиск, единые фильтры, единая модерация. Логически они разделены в UI (личный кабинет vs кабинет магазина) и в правах доступа, но физически это одна сущность. Для модернизации это важно: любые изменения схемы `listings` затрагивают обе ветки одновременно.

## Ограничения анализа БД

- Структура проверена на живой БД; данные — только чтение.
- Смысл отдельных JSONB-полей (`site_settings`, `category_filters`) выводился из кода, а не документированной схемы.
- `orders`, `cart_items`, `auctions`, `withdrawals` остались от удалённых функций (см. `server/app.js:65-67`: «безопасные сделки (orders), корзина, аукционы и вывод средств удалены из продукта») — таблицы в БД есть, но продукт их не использует.
