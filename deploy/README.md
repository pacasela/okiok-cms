# deploy/

Готовые конфиги для боевого сервера (Linux + nginx + PM2/systemd).

| Файл | Назначение |
|---|---|
| `../deploy-board-nginx.conf` | Основной nginx-конфиг сайта: HTTPS, проксирование на `127.0.0.1:3021`, rate-limit, WebSocket, кэширование. |
| `nginx-shop-domains.conf.tpl` | Шаблон nginx для поддоменов магазинов (`company.okiok.ru`). Замените `__DOMAIN__`, `__CERT__`, `__KEY__`, `__DIST__`, `__UPSTREAM__`. |
| `logrotate/okiok-pm2` | Ротация логов PM2 (скопировать в `/etc/logrotate.d/okiok-pm2`). |

## Установка конфигов

```bash
# nginx
sudo cp deploy-board-nginx.conf /etc/nginx/sites-enabled/okiok.ru
sudo nginx -t && sudo systemctl reload nginx

# logrotate
sudo cp deploy/logrotate/okiok-pm2 /etc/logrotate.d/okiok-pm2
```

## Автозапуск и бэкапы

Автозапуск сервера через PM2:

```bash
pm2 start server/index.js --name board-api
pm2 save
pm2 startup
```

Ежедневный бэкап БД (пример crontab):

```cron
17 3 * * * pg_dump "postgres://board_user:ПАРОЛЬ@localhost:5432/board_main" | gzip > /var/backups/okiok-$(date +\%F).sql.gz
```

Мониторинг: `curl -fsS http://127.0.0.1:3021/api/health` (HTTP 200 + `{"status":"ok"}`).
