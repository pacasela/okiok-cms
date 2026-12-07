@echo off
setlocal EnableExtensions
title OkiOk CMS
cd /d "%~dp0"

echo ==========================================
echo   OkiOk CMS
echo ==========================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ошибка] Node.js не найден.
  echo Установите Node.js 20 LTS: https://nodejs.org/
  echo После установки запустите start.cmd снова.
  echo.
  pause
  exit /b 1
)

if not exist "node_modules\express" (
  echo [1/2] Устанавливаю зависимости...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo.
    echo [ошибка] Не удалось установить зависимости.
    pause
    exit /b 1
  )
) else (
  echo [1/2] Зависимости уже установлены.
)

echo [2/2] Подготовка базы и сборки...
node scripts\setup.mjs
if errorlevel 1 (
  echo.
  echo [ошибка] Подготовка не завершена. Исправьте причину выше и запустите start.cmd снова.
  pause
  exit /b 1
)

echo.
echo   Адрес:  http://localhost:3021/
echo   Остановка: Ctrl+C
echo.

start "" cmd /c "timeout /t 3 >nul & start "" http://localhost:3021/"
node server\index.js

echo.
echo Сервер остановлен.
pause
