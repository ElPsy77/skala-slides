# Обновление программы. Презентации, записи и модели лежат отдельно, в папке SkalaSlides, и не меняются.
# Если программа взята через git, обновляет через git. Если скачана архивом, скачивает свежий архив с GitHub.
#   -Quiet  без вопросов и остановок
#   -From   другой адрес архива (нужен для проверки самого обновления)
param([switch]$Quiet, [string]$From = 'https://github.com/ElPsy77/skala-slides/archive/refs/heads/main.zip')
. (Join-Path $PSScriptRoot 'common.ps1')
trap { Finish "Не получилось обновить: $($_.Exception.Message)" 1 }

function Get-Version {
    if ((Get-Content (Join-Path $root 'server\skala\__init__.py') -Raw) -match '__version__\s*=\s*"([^"]+)"') { return $Matches[1] }
}

function Update-WithGit {
    $changed = & git -C $root status --porcelain
    if ($changed) {
        Say 'В папке программы есть файлы, которые вы меняли:'
        $changed | Select-Object -First 10 | ForEach-Object { Say $_ 'DarkGray' }
        Finish 'Чтобы их не затереть, обновление остановлено. Сохраните изменения в git и запустите этот файл ещё раз.' 1
    }
    & git -C $root pull --ff-only
    if ($LASTEXITCODE) { Finish 'Git не смог получить новую версию. Проверьте интернет.' 1 }
}

# Возвращает, что пошло не так, или ничего, если новая версия на месте.
function Get-NewVersion([string]$temp) {
    try { Invoke-WebRequest -UseBasicParsing $From -OutFile "$temp\new.zip" } catch { return "Не удалось скачать новую версию. Проверьте интернет. ($($_.Exception.Message))" }
    # Не Expand-Archive: если файл набрать в PowerShell 7, сюда попадает его модуль, а он здесь не работает.
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory("$temp\new.zip", "$temp\new")
    $new = Get-ChildItem "$temp\new" -Directory | Select-Object -First 1
    if (-not $new -or -not (Test-Path (Join-Path $new.FullName 'server\skala\launcher.py'))) { return 'В архиве не оказалось программы. Ничего не изменено.' }
    # Собранный интерфейс меняется целиком: у его файлов каждый раз новые имена.
    $dist = Join-Path $root 'web\dist'
    if (Test-Path $dist) { Remove-Item -Recurse -Force $dist }
    Copy-Item (Join-Path $new.FullName '*') $root -Recurse -Force
}

function Update-WithArchive {
    Say 'Скачиваю новую версию…'
    $temp = Join-Path ([IO.Path]::GetTempPath()) "skala-update-$PID"
    New-Item -ItemType Directory -Force $temp | Out-Null
    try { $problem = Get-NewVersion $temp } finally { Remove-Item -Recurse -Force $temp -ErrorAction SilentlyContinue }
    if ($problem) { Finish $problem 1 }
}

Write-Host ''
Say 'Скала: обновление' 'Cyan'
Say "Сейчас стоит версия $(Get-Version). Презентации обновление не трогает."
Write-Host ''
Close-App
if (Test-Path (Join-Path $root '.git')) {
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Finish 'Эта папка получена через git, но сам git на компьютере не найден. Установите его с git-scm.com.' 1 }
    Update-WithGit
} else { Update-WithArchive }

# Обновление оставляет тот же движок, что стоит сейчас: сам на видеокарту или на процессор не переключает.
$more = @('-Quiet')
$packages = Join-Path $data 'venv\Lib\site-packages'
if ((Test-Path $packages) -and -not (Get-ChildItem $packages -Filter 'onnxruntime_gpu-*')) { $more += '-Cpu' }
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'install.ps1') @more
if ($LASTEXITCODE) { Finish 'Программа обновлена, но библиотеки нет. Запустите файл install.' 1 }
Finish "Готово, теперь стоит версия $(Get-Version). Открывайте программу файлом start." 0
