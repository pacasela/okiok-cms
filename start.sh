#!/usr/bin/env bash
# Быстрый запуск OkiOk CMS на Linux/macOS: ./start.sh
set -euo pipefail
cd "$(dirname "$0")"

echo "=========================================="
echo "  OkiOk CMS"
echo "=========================================="
echo

if ! command -v node >/dev/null 2>&1; then
  echo "[ошибка] Node.js не найден. Установите Node.js 20 LTS: https://nodejs.org/"
  exit 1
fi

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "$NODE_MAJOR" -lt 18 ]; then
  echo "[ошибка] Нужен Node.js 18 или новее. Сейчас: $(node -v)"
  exit 1
fi

if [ ! -d node_modules/express ]; then
  echo "[1/2] Устанавливаю зависимости..."
  npm install --no-audit --no-fund
else
  echo "[1/2] Зависимости уже установлены."
fi

echo "[2/2] Подготовка базы и сборки..."
node scripts/setup.mjs

echo
echo "  Адрес:  http://localhost:3021/"
echo "  Остановка: Ctrl+C"
echo

open_browser() {
  sleep 3
  if command -v xdg-open >/dev/null 2>&1; then
    xdg-open "http://localhost:3021/" >/dev/null 2>&1 || true
  elif command -v open >/dev/null 2>&1; then
    open "http://localhost:3021/" >/dev/null 2>&1 || true
  fi
}
open_browser &

exec node server/index.js
