#!/bin/bash
# /usr/local/bin/okiok-shop-domains-sync
#
# Синхронизирует SAN-сертификат Let's Encrypt `shop-domains` с активными
# поддоменами магазинов из company_domains. Запускается:
#   - по systemd timer каждые 2 минуты (страховка);
#   - из API при одобрении заявки (sudo -n, см. sudoers).
#
# Сертификат один на все поддомены (до 90 имён), чтобы не плодить
# nginx-конфиги и не упираться в лимиты Let's Encrypt. При добавлении новых
# адресов certbot расширяет существующий сертификат (--expand), сохраняя
# ранее выданные имена. Продление — штатным certbot renew (webroot).
set -uo pipefail

CERT_NAME="shop-domains"
CERT_DIR="/etc/letsencrypt/live/${CERT_NAME}"
WEBROOT="/var/www/html"
LOG="/var/log/okiok-shop-domains-sync.log"
LOCK="/run/lock/okiok-shop-domains-sync.lock"
DB_NAME="board_main"
MAX_NAMES=90

log() {
  printf '%s %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*" >> "$LOG"
}

mkdir -p "$(dirname "$LOCK")"
exec 9>"$LOCK"
# Ждём завершения параллельного запуска (таймер + одобрение заявки), чтобы
# второй вызов увидел уже добавленные домены и не завершился впустую.
if ! flock -w 150 9; then
  log "WARN: lock timeout, skip"
  exit 0
fi

# Активные поддомены магазинов. В БД хранится только метка (name), а в
# сертификат и nginx попадает полное имя name.okiok.ru. Метку проверяем тем же
# шаблоном, что и backend.
DB_DOMAINS="$(
  runuser -u postgres -- psql -d "$DB_NAME" -tAc \
    "SELECT DISTINCT lower(subdomain) || '.okiok.ru'
       FROM company_domains
      WHERE status = 'active'
        AND (expires_at IS NULL OR expires_at > now())
        AND lower(subdomain) ~ '^[a-z0-9][a-z0-9-]{1,30}\$'
      ORDER BY 1" 2>/dev/null \
  | tr -d '\r' | sed '/^[[:space:]]*$/d' | sort -u
)"

EXISTING=""
HAS_CERT=0
if [ -f "$CERT_DIR/cert.pem" ]; then
  HAS_CERT=1
  EXISTING="$(openssl x509 -in "$CERT_DIR/cert.pem" -noout -ext subjectAltName 2>/dev/null \
    | tr ',' '\n' | sed -n 's/^[[:space:]]*DNS://p' | tr -d '\r' \
    | sed '/^[[:space:]]*$/d' | sort -u)"
fi

MISSING=()
while IFS= read -r domain; do
  [ -z "$domain" ] && continue
  if ! printf '%s\n' "$EXISTING" | grep -qxF "$domain"; then
    MISSING+=("$domain")
  fi
done <<< "$DB_DOMAINS"

if [ "${#MISSING[@]}" -eq 0 ]; then
  exit 0
fi

# Собираем полный список: прежние имена + новые. Так --expand никогда
# не выкинет уже выданные поддомены.
TARGET="$(printf '%s\n%s\n' "$EXISTING" "$(printf '%s\n' "${MISSING[@]}")" | sed '/^[[:space:]]*$/d' | sort -u)"
COUNT="$(printf '%s\n' "$TARGET" | wc -l | tr -d ' ')"
if [ "$COUNT" -gt "$MAX_NAMES" ]; then
  log "ERROR: too many domains for one certificate (${COUNT} > ${MAX_NAMES}); new: ${MISSING[*]}"
  echo "too many domains" >&2
  exit 1
fi

ARGS=()
while IFS= read -r domain; do
  [ -n "$domain" ] && ARGS+=(-d "$domain")
done <<< "$TARGET"

EXPAND_FLAG=()
if [ "$HAS_CERT" -eq 1 ]; then
  EXPAND_FLAG=(--expand)
fi

log "requesting ${CERT_NAME}: adding ${MISSING[*]} (total ${COUNT})"
OUT="$(certbot certonly --webroot -w "$WEBROOT" \
  --cert-name "$CERT_NAME" "${EXPAND_FLAG[@]}" \
  --non-interactive --agree-tos --keep-until-expiring \
  --deploy-hook "systemctl reload nginx" \
  "${ARGS[@]}" 2>&1)"
RC=$?

if [ "$RC" -ne 0 ]; then
  log "FAILED rc=${RC}: $(printf '%s' "$OUT" | tail -c 1500 | tr '\n' ' ')"
  printf '%s\n' "$OUT" | tail -n 5 >&2
  exit "$RC"
fi

if ! nginx -t >> "$LOG" 2>&1; then
  log "FAILED: nginx -t failed after certificate update"
  exit 1
fi
systemctl reload nginx >> "$LOG" 2>&1 || true
log "OK: certificate ${CERT_NAME} updated (${COUNT} names)"
echo "OK"
exit 0
