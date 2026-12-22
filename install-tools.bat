@echo off
chcp 65001 >nul
echo Установка Tauri CLI (нужен установленный Rust)...
cargo install tauri-cli --version "^2" --locked
pause
