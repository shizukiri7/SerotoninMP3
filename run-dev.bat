@echo off
chcp 65001 >nul
echo Запуск SerotoninMP3 в режиме разработки...
cargo tauri dev
pause
