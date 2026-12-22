$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$confPath = Join-Path $root "src-tauri\tauri.conf.json"
$pubPath = Join-Path $root "updater.key.pub"
if (-not (Test-Path $pubPath)) { Write-Host "Не найден файл updater.key.pub - сначала создайте ключ (updates-setup.bat)."; exit 1 }
$pub = (Get-Content -Raw -Encoding UTF8 $pubPath).Trim()

Write-Host "Введите данные вашего репозитория на GitHub (из адреса github.com/ИМЯ/РЕПОЗИТОРИЙ)."
$user = (Read-Host "Имя пользователя GitHub").Trim()
$repo = (Read-Host "Название репозитория").Trim()
if (-not $user -or -not $repo) { Write-Host "Нужно ввести оба значения."; exit 1 }

$text = Get-Content -Raw -Encoding UTF8 $confPath
$text = [regex]::Replace($text, '"pubkey"\s*:\s*"[^"]*"', ('"pubkey": "' + $pub + '"'))
$endpoint = "https://github.com/$user/$repo/releases/latest/download/latest.json"
$text = [regex]::Replace($text, '"https://github\.com/[^"]*/latest\.json"', ('"' + $endpoint + '"'))
[System.IO.File]::WriteAllText($confPath, $text, (New-Object System.Text.UTF8Encoding $false))
Write-Host ""
Write-Host "Готово. Адрес обновлений: $endpoint"
