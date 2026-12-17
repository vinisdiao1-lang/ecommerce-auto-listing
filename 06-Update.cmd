@echo off
setlocal
chcp 65001 >nul
powershell.exe -NoLogo -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0scripts\windows-setup.ps1" -Action update %*
set "ECOMMERCE_EXIT=%errorlevel%"
pause
exit /b %ECOMMERCE_EXIT%
