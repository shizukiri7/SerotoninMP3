@echo off
cd /d "%~dp0"
if not exist updater.key goto no_key
set "TAURI_SIGNING_PRIVATE_KEY=%CD%\updater.key"
set "TAURI_SIGNING_PRIVATE_KEY_PASSWORD="
if exist updater.pass set /p TAURI_SIGNING_PRIVATE_KEY_PASSWORD=<updater.pass
echo Building SerotoninMP3 ^(the first build takes 5-15 minutes^)...
cargo tauri build
if errorlevel 1 goto fail
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0make-release-files.ps1"
echo.
echo Open the "release" folder and upload both files to GitHub Releases ^(see UPDATES.md^).
pause
exit /b 0

:no_key
echo First set up auto-updates: run updates-setup.bat
pause
exit /b 1

:fail
echo Build failed.
pause
exit /b 1
