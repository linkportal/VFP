@echo off
title Gerenciar VFP
cd /d "%~dp0"
:menu
cls
echo ==============================
echo        VFP - Gerenciar
echo ==============================
echo 1 - Iniciar / reiniciar
echo 2 - Parar
echo 3 - Ver logs
echo 4 - Status
echo 5 - Sair
echo.
set /p op=Escolha: 
if "%op%"=="1" pm2 restart vfp & goto menu
if "%op%"=="2" pm2 stop vfp & goto menu
if "%op%"=="3" pm2 logs vfp --lines 50 & pause & goto menu
if "%op%"=="4" pm2 describe vfp & pause & goto menu
if "%op%"=="5" exit
goto menu
