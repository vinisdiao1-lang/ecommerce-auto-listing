@echo off
setlocal
chcp 65001 >nul
set "ECOMMERCE_NODE=%~dp0..\.runtime\node\node.exe"
if not exist "%ECOMMERCE_NODE%" (
  for /f "delims=" %%I in ('where node 2^>nul') do (
    set "ECOMMERCE_NODE=%%I"
    goto :run
  )
  echo Run 01-Install.cmd first.
  exit /b 1
)
:run
"%ECOMMERCE_NODE%" "%~dp0..\src\ktt-auto-cli.mjs" %*
exit /b %errorlevel%
