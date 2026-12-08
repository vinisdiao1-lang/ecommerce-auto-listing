@echo off
setlocal
set "ECOMMERCE_NODE=%~dp0..\.runtime\node\node.exe"
if not exist "%ECOMMERCE_NODE%" (
  echo Run 01-Install.cmd first.
  exit /b 1
)
"%ECOMMERCE_NODE%" "%~dp0..\src\agent-cli.mjs" %*
exit /b %errorlevel%
