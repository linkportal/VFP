@echo off
title VFP - PM2
cd /d "%~dp0"
pm2 delete vfp >nul 2>&1
pm2 start ecosystem.config.js
pm2 save
echo.
echo VFP disponivel em http://localhost:3130
pause
