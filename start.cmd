@echo off
setlocal EnableExtensions
title VibeBoard CMS
cd /d "%~dp0"

echo ==========================================
echo   VibeBoard CMS
echo ==========================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [Ошибка] Node.js не найден.
  echo Установите Node.js 20 LTS: https://nodejs.org/
  echo После установки закройте это окно и запустите start.cmd снова.
  echo.
  pause
  exit /b 1
)

for /f "delims=." %%v in ('node -p "process.versions.node"') do set "NODE_MAJOR=%%v"
if %NODE_MAJOR% LSS 18 (
  echo [Ошибка] Нужен Node.js 18 или новее. Сейчас установлен:
  node -v
  echo Обновите Node.js: https://nodejs.org/
  echo.
  pause
  exit /b 1
)

if not exist "node_modules\express" (
  echo [1/3] Устанавливаю зависимости. Это может занять пару минут...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo.
    echo [Ошибка] Не удалось установить зависимости.
    echo Проверьте подключение к интернету и запустите start.cmd снова.
    pause
    exit /b 1
  )
) else (
  echo [1/3] Зависимости уже установлены.
)

if not exist "dist\index.html" (
  echo [2/3] Собираю фронтенд...
  call npm run build
  if errorlevel 1 (
    echo.
    echo [Ошибка] Сборка фронтенда завершилась ошибкой.
    pause
    exit /b 1
  )
) else (
  echo [2/3] Фронтенд уже собран.
)

if exist "server\.env" (
  set "TARGET=http://localhost:3021/"
) else (
  set "TARGET=http://localhost:3021/install"
)

echo [3/3] Запускаю сервер...
echo.
echo   Адрес:  %TARGET%
echo   Ключ установки появится ниже, в этом окне.
echo   Остановка: Ctrl+C
echo.

rem Браузер открывает сам лаунчер, поэтому установщику не нужно это повторять.
set "NO_OPEN=1"
start "" cmd /c "timeout /t 3 >nul & start "" "%TARGET%""

node server\index.js
echo.
echo Сервер остановлен.
pause
