#!/usr/bin/env bash
# Однокнопочный запуск VibeBoard CMS на Linux/macOS.
# Использование: ./start.sh
set -euo pipefail
cd "$(dirname "$0")"

echo "=========================================="
echo "  VibeBoard CMS"
echo "=========================================="
echo

if ! command -v node >/dev/null 2>&1; then
  echo "[Ошибка] Node.js не найден."
  echo "Установите Node.js 20 LTS: https://nodejs.org/"
  exit 1
fi

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "$NODE_MAJOR" -lt 18 ]; then
  echo "[Ошибка] Нужен Node.js 18 или новее. Сейчас: $(node -v)"
  exit 1
fi

if [ ! -d node_modules/express ]; then
  echo "[1/3] Устанавливаю зависимости. Это может занять пару минут..."
  npm install --no-audit --no-fund
else
  echo "[1/3] Зависимости уже установлены."
fi

if [ ! -f dist/index.html ]; then
  echo "[2/3] Собираю фронтенд..."
  npm run build
else
  echo "[2/3] Фронтенд уже собран."
fi

PORT_VALUE="${PORT:-3021}"
if [ -f server/.env ]; then
  TARGET="http://localhost:${PORT_VALUE}/"
else
  TARGET="http://localhost:${PORT_VALUE}/install"
fi

echo "[3/3] Запускаю сервер..."
echo
echo "  Адрес:  $TARGET"
echo "  Ключ установки появится ниже, в этом окне."
echo "  Остановка: Ctrl+C"
echo

open_browser() {
  sleep 3
  if command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$TARGET" >/dev/null 2>&1 || true
  elif command -v open >/dev/null 2>&1; then
    open "$TARGET" >/dev/null 2>&1 || true
  fi
}
open_browser &

export NO_OPEN=1
exec node server/index.js
