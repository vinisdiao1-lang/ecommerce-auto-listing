@echo off
setlocal
powershell.exe -NoLogo -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0scripts\windows-setup.ps1" -Action install %*
set "ECOMMERCE_EXIT=%errorlevel%"
pause
exit /b %ECOMMERCE_EXIT%
