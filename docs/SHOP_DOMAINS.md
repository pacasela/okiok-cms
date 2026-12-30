# Поддомены магазинов (`name.okiok.ru`)

Магазин компании может получить адрес вида `name.okiok.ru` (аренда или покупка).
Заявка создаётся в кабинете/тарифах (`POST /api/services/domain/buy`), оплата
списывается с баланса, адрес появляется в `company_domains` только после
одобрения администратором (`POST /api/admin/domains/:id/approve`).

## Как устроено подключение

1. **DNS**: wildcard-запись `*.okiok.ru → 85.192.35.85` (сейчас на NS reg.ru).
2. **Nginx**: `/etc/nginx/sites-available/shop-subdomains` (копия —
   `deploy/nginx-shop-subdomains.conf`) обслуживает одноуровневые поддомены
   `*.okiok.ru`: HTTP — ACME-challenge и редирект на HTTPS, HTTPS — прокси на
   `127.0.0.1:3021` тем же `Host`. Точные блоки `okiok.ru`, `www.okiok.ru`,
   `oc.okiok.ru` имеют приоритет.
3. **TLS**: один сертификат Let's Encrypt `shop-domains` на все активные
   поддомены (SAN, webroot `/var/www/html`). Выпуск/расширение и продление —
   `certbot` (snap) + deploy-hook `systemctl reload nginx`.
4. **Синхронизация**: `/usr/local/bin/okiok-shop-domains-sync` читает
   активные (`status='active'`, не истёкшие) `company_domains`, добавляет новые
   имена в сертификат (`--expand`, не более 90 имён), проверяет `nginx -t` и
   перезагружает nginx.
   - Запускается из `approve` заявки (`sudo -n` по правилу
     `/etc/sudoers.d/okiok-shop-domains`, ответ API содержит `tls: {ok, error}`);
   - и по `systemd`-таймеру `okiok-shop-domains-sync.timer` каждые 2 минуты
     (страховка, если одобрение было при недоступном certbot).
5. **SPA**: `server/html-meta.js` по `Host` находит активный поддомен и
   подставляет в `index.html` `window.__OK_SHOP_SLUG__` + `window.__OK_SHOP_HOST__`.
   Роутер открывает `/company/:slug`; для неизвестного/освободившегося
   поддомена — страницу «Магазин не найден» (HTTP 404, noindex).

## Установка на сервер

```bash
sudo install -o root -g root -m 0755 deploy/okiok-shop-domains-sync.sh /usr/local/bin/okiok-shop-domains-sync
sudo install -o root -g root -m 0644 deploy/okiok-shop-domains-sync.service /etc/systemd/system/
sudo install -o root -g root -m 0644 deploy/okiok-shop-domains-sync.timer /etc/systemd/system/
sudo install -o root -g root -m 0440 deploy/okiok-shop-domains.sudoers /etc/sudoers.d/okiok-shop-domains
sudo visudo -cf /etc/sudoers.d/okiok-shop-domains

sudo install -o root -g root -m 0644 deploy/nginx-shop-subdomains.conf /etc/nginx/sites-available/shop-subdomains
sudo ln -sfn /etc/nginx/sites-available/shop-subdomains /etc/nginx/sites-enabled/shop-subdomains
```

Первый сертификат (если `shop-domains` ещё не существует):

```bash
sudo certbot certonly --webroot -w /var/www/html \
  --cert-name shop-domains -d <первый-активный-поддомен>.okiok.ru \
  --non-interactive --agree-tos --deploy-hook "systemctl reload nginx"
sudo nginx -t && sudo systemctl reload nginx
sudo systemctl daemon-reload
sudo systemctl enable --now okiok-shop-domains-sync.timer
```

Включить услугу в настройках сайта: `site_settings.shop_domains_enabled = true`
(админка → Настройки → Поддомены магазинов).

## Проверка

```bash
# сертификат и имена
sudo certbot certificates --cert-name shop-domains
echo | openssl s_client -connect 127.0.0.1:443 -servername name.okiok.ru 2>/dev/null \
  | openssl x509 -noout -subject -ext subjectAltName

# маршрутизация и мета
curl -sI https://name.okiok.ru/
curl -s https://name.okiok.ru/ | grep -o '__OK_SHOP_[A-Z_]*__[^<]*'

# продление (без реального выпуска)
sudo certbot renew --dry-run --cert-name shop-domains --no-random-sleep-on-renew
```

## Ограничения

- Один сертификат до 90 имён; при большем числе магазинов нужно разбить на
  несколько сертификатов/конфигов.
- Освобождённые поддомены остаются в SAN до следующего перевыпуска
  сертификата (маршрутизация для них отдаёт 404 «Магазин не найден»).
- Лимит Let's Encrypt: 50 новых сертификатов на домен в неделю (каждое
  одобрение с новым именем — один выпуск; таймер батчит имена).
