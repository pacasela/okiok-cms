@echo off
title OkiOk local server (3021)
setlocal
set "PATH=C:\Program Files\nodejs;%PATH%"
cd /d "%~dp0"
echo ==========================================
echo   OkiOk local server: http://localhost:3021
echo   Stop: Ctrl+C
echo ==========================================
node server\index.js
pause
