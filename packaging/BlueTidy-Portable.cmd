@echo off
setlocal
set "BLUETIDY_DATA_DIR=%~dp0Data"
if not exist "%BLUETIDY_DATA_DIR%" mkdir "%BLUETIDY_DATA_DIR%"
start "BlueTidy" "%~dp0BlueTidy.exe"
endlocal
