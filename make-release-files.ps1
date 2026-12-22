# Собирает папку release\ с двумя файлами для GitHub Releases: установщик и latest.json.
# Старые файлы в release\ удаляются, остаётся только последняя версия.
param([string]$Notes = $null)
$ErrorActionPreference = "Stop"
if ($null -eq $Notes) { $Notes = Read-Host "Что нового в этой версии (одна строка, можно оставить пустым)" }
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$conf = Get-Content -Raw -Encoding UTF8 (Join-Path $root "src-tauri\tauri.conf.json") | ConvertFrom-Json
$version = $conf.version
$endpoint = $conf.plugins.updater.endpoints[0]
if ($endpoint -match 'github\.com/([^/]+)/([^/]+)/releases') { $user = $Matches[1]; $repo = $Matches[2] }
else { throw "В tauri.conf.json не настроен адрес GitHub. Запустите updates-setup.bat" }

$nsis = Join-Path $root "src-tauri\target\release\bundle\nsis"
$exe = Get-ChildItem $nsis -Filter ("*_" + $version + "_x64-setup.exe") | Select-Object -First 1
if (-not $exe) { throw "Не найден установщик версии $version в $nsis. Сначала соберите проект (build-release.bat)." }
$sigFile = $exe.FullName + ".sig"
if (-not (Test-Path $sigFile)) { throw "Нет файла подписи $sigFile. Соберите проект через build-release.bat (нужен updater.key)." }
$sig = (Get-Content -Raw -Encoding UTF8 $sigFile).Trim()

$out = Join-Path $root "release"
if (Test-Path $out) { Get-ChildItem $out -File | Remove-Item -Force }   # убираем файлы прошлых версий
New-Item -ItemType Directory -Force $out | Out-Null
Copy-Item $exe.FullName $out -Force

$url = "https://github.com/$user/$repo/releases/download/v$version/" + $exe.Name
$obj = [ordered]@{
  version  = $version
  notes    = $Notes
  pub_date = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
  platforms = [ordered]@{ "windows-x86_64" = [ordered]@{ signature = $sig; url = $url } }
}
[System.IO.File]::WriteAllText((Join-Path $out "latest.json"), ($obj | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding $false))
Write-Host ""
Write-Host "Готово! В папке release\ лежат два файла для загрузки на GitHub:"
Write-Host "  1) $($exe.Name)"
Write-Host "  2) latest.json"
Write-Host "Тег релиза на GitHub: v$version"
