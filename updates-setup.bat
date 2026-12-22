@echo off
cd /d "%~dp0"
echo ============================================================
echo  SerotoninMP3 - auto-update setup ^(run this ONCE^)
echo ============================================================
echo.
if exist updater.key goto have_key
echo Creating a secret signing key.
echo When asked for a password just press Enter ^(no password^).
echo.
cargo tauri signer generate -w updater.key
if errorlevel 1 goto fail_key
goto configure

:have_key
echo updater.key already exists - a new key is not needed.
echo.

:configure
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0configure-updates.ps1"
echo.
echo IMPORTANT: back up updater.key ^(USB drive or cloud^).
echo Without it you cannot publish updates.
echo Never send it to anyone and never upload it to GitHub.
pause
exit /b 0

:fail_key
echo.
echo Could not create the key. Make sure Tauri CLI is installed: run install-tools.bat
pause
exit /b 1
