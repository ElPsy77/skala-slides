# Установка: своё окружение Python, библиотеки и модели распознавания.
# Всё складывается в папку SkalaSlides в профиле пользователя. Настройки Windows не меняются.
# Повторный запуск безопасен: чинит недостающее, презентации не трогает.
#   -Cpu    не использовать видеокарту
#   -Quiet  без вопросов и остановок
param([switch]$Cpu, [switch]$Quiet)
. (Join-Path $PSScriptRoot 'common.ps1')
trap { Finish "Неожиданная ошибка: $($_.Exception.Message)" 1 }
$server = Join-Path $root 'server'
$venv = Join-Path $data 'venv'
$own = Join-Path $venv 'Scripts\python.exe'
$pythonPage = 'https://www.python.org/downloads/windows/'
$runtimeLink = 'https://aka.ms/vc14/vc_redist.x64.exe'

# Подходит обычный 64-битный Python 3.12-3.14: для других нет готовых библиотек.
function Test-Python([string]$exe, [string[]]$before = @()) {
    $check = "import sys, platform; ok = (3, 12) <= sys.version_info[:2] <= (3, 14) and platform.machine() == 'AMD64' and sys.maxsize > 2**32 and getattr(sys, '_is_gil_enabled', lambda: True)(); print(sys.executable if ok else '')"
    try { $found = & $exe @before -c $check 2>$null } catch { return $null }
    if ($found -and (Test-Path $found)) { return $found }
    return $null
}

function Find-Python {
    if (Get-Command py -ErrorAction SilentlyContinue) {
        foreach ($v in '-3.14', '-3.13', '-3.12') { $p = Test-Python 'py' @($v); if ($p) { return $p } }
    }
    foreach ($folder in "$env:LOCALAPPDATA\Programs\Python", $env:ProgramFiles) {
        foreach ($v in 'Python314', 'Python313', 'Python312') {
            $exe = "$folder\$v\python.exe"
            if (Test-Path $exe) { $p = Test-Python $exe; if ($p) { return $p } }
        }
    }
    if (Get-Command python -ErrorAction SilentlyContinue) { return Test-Python 'python' }
    return $null
}

function Get-Python {
    $python = Find-Python
    if ($python) { return $python }
    Say 'Нужен Python. Это бесплатная программа, на которой написана «Скала». На компьютере её нет.'
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        if (-not $Quiet) { Start-Process $pythonPage }
        Finish "Скачайте Python 3.14 со страницы $pythonPage, установите и запустите этот файл ещё раз." 1
    }
    if (-not (Ask 'Установить Python 3.14 с python.org сейчас?')) { Finish "Без Python не обойтись. Его можно поставить и самому: $pythonPage" 1 }
    Say 'Устанавливаю Python, это займёт пару минут…'
    & winget install --exact --id Python.Python.3.14 --source winget --scope user --silent --accept-source-agreements --accept-package-agreements | Out-Host
    $python = Find-Python
    if (-not $python) { Finish 'Python установился не до конца. Перезагрузите компьютер и запустите этот файл ещё раз.' 1 }
    return $python
}

# Движку распознавания нужны библиотеки Microsoft Visual C++. На многих компьютерах они уже есть, на новых бывает нет.
function Test-Runtime {
    $files = 'msvcp140.dll', 'msvcp140_1.dll' | ForEach-Object { Join-Path $env:SystemRoot "System32\$_" }
    if ($files | Where-Object { -not (Test-Path $_) }) { return $false }
    $v = (Get-Item $files[0]).VersionInfo
    return $v.FileMajorPart -gt 14 -or ($v.FileMajorPart -eq 14 -and $v.FileMinorPart -ge 44)
}

function Install-Runtime {
    if (Test-Runtime) { return }
    Say 'Для распознавания нужны библиотеки Microsoft Visual C++. Их нет, или они старые.'
    if ((Get-Command winget -ErrorAction SilentlyContinue) -and (Ask 'Установить их? Windows спросит разрешение, издатель - Microsoft Corporation.')) {
        & winget install --exact --id Microsoft.VCRedist.2015+.x64 --source winget --silent --accept-source-agreements --accept-package-agreements | Out-Host
    }
    if (-not (Test-Runtime)) { Say "Библиотек пока нет: слайды делать можно, распознавать записи нельзя. Поставьте их сами: $runtimeLink" 'Yellow' }
}

function Test-Gpu {
    if ($Cpu -or -not (Get-Command nvidia-smi -ErrorAction SilentlyContinue)) { return $false }
    try { $line = & nvidia-smi --query-gpu=driver_version,memory.total --format=csv,noheader,nounits 2>$null | Select-Object -First 1 } catch { return $false }
    if ($line -notmatch '^\s*(\d+)[\d.]*\s*,\s*(\d+)') { return $false }
    $driver = [int]$Matches[1]; $memory = [int]$Matches[2]
    if ($memory -lt 3500) { Say 'У видеокарты мало памяти, распознавать будет процессор.'; return $false }
    if ($driver -lt 580) { Say "Драйвер видеокарты старый ($driver, нужен 580 или новее), пока распознавать будет процессор. Обновите драйвер и запустите установку ещё раз: станет быстрее."; return $false }
    return $true
}

function Test-Space([double]$need) {
    try { $free = (New-Object IO.DriveInfo ([IO.Path]::GetPathRoot($data))).AvailableFreeSpace / 1GB } catch { return }
    if ($free -lt $need) { Finish ('На диске мало места: свободно {0:N1} ГБ, а нужно {1} ГБ. Освободите место и запустите этот файл ещё раз.' -f $free, $need) 1 }
}

# Долгая команда: вместо сотен строк на английском показываем, сколько прошло времени. Подробности в журнале.
function Invoke-Long([string]$text, [string[]]$arguments) {
    New-Item -ItemType Directory -Force (Join-Path $data 'logs') | Out-Null
    $log = Join-Path $data 'logs\install.log'
    $quoted = $arguments | ForEach-Object { if ($_ -match '\s') { "`"$_`"" } else { $_ } }
    $p = Start-Process -FilePath $own -ArgumentList $quoted -NoNewWindow -PassThru -RedirectStandardOutput $log -RedirectStandardError "$log.err"
    $null = $p.Handle
    $clock = [Diagnostics.Stopwatch]::StartNew()
    while (-not $p.WaitForExit(1000)) { Write-Host ("`r  {0} {1}:{2:00}   " -f $text, [int][Math]::Floor($clock.Elapsed.TotalMinutes), $clock.Elapsed.Seconds) -NoNewline }
    Write-Host ("`r  {0} {1}      " -f $text, $(if ($p.ExitCode) { 'не вышло.' } else { 'готово.' }))
    if ($p.ExitCode) { Get-Content "$log.err" -Tail 6 -ErrorAction SilentlyContinue | ForEach-Object { Say $_ 'DarkGray' } }
    return $p.ExitCode
}

Write-Host ''
Say 'Скала: установка' 'Cyan'
Say "Программа и ваши песни будут лежать в папке $data"
Write-Host ''
Close-App

$gpu = Test-Gpu
$fresh = -not (Test-Path $own)
if (-not $fresh) {
    # Python, на котором собрано окружение, могли удалить: тогда собираем его заново.
    try { & $own -c 'pass' 2>$null; $fresh = [bool]$LASTEXITCODE } catch { $fresh = $true }
}
if ($fresh) {
    Test-Space $(if ($gpu) { 7 } else { 2.5 })
    $python = Get-Python
    New-Item -ItemType Directory -Force $data | Out-Null
    Say 'Готовлю место для программы…'
    & $python -m venv --clear $venv
    if ($LASTEXITCODE) { Finish 'Не удалось подготовить окружение Python. Проверьте, что в папку профиля можно записывать файлы.' 1 }
}
Install-Runtime

# Два варианта движка мешают друг другу, поэтому лишний убираем.
$engine, $other = if ($gpu) { 'requirements-gpu.txt', 'onnxruntime' } else { 'requirements-cpu.txt', 'onnxruntime-gpu' }
if ((& $own -m pip list --disable-pip-version-check --format=freeze) -match "^$other==") { & $own -m pip uninstall --yes --quiet --disable-pip-version-check $other }
$size = if ($gpu) { 'около 2 ГБ, обычно 5-15 минут' } else { 'около 100 МБ, обычно 1-3 минуты' }
$code = Invoke-Long "Скачиваю библиотеки ($size)…" @('-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', '--only-binary=:all:', '-r', (Join-Path $server 'requirements.txt'), '-r', (Join-Path $server $engine))
if ($code) { Finish "Библиотеки не установились. Проверьте интернет и запустите этот файл ещё раз. Подробности: $data\logs\install.log" 1 }

Say 'Скачиваю модель распознавания. Это один раз, потом интернет не нужен.'
Push-Location $server
$more = @(); if ($gpu) { $more += '--gpu' }
try { & $own -X utf8 -m skala.setup @more } finally { Pop-Location }
if ($LASTEXITCODE) { Finish 'Установка не закончена. Запустите этот файл ещё раз, он продолжит с того же места.' 1 }

# Windows помечает скачанные файлы и переспрашивает при каждом запуске. Установку вы уже разрешили,
# поэтому снимаем пометку, но только с файлов запуска самой программы.
Get-ChildItem $root -File -Filter '*.bat' | Unblock-File
Get-ChildItem $PSScriptRoot -File -Filter '*.ps1' | Unblock-File

if ($Quiet) { Finish 'Всё готово. Дальше открывайте программу файлом start.' 0 }
Write-Host ''
Say 'Всё готово. Дальше открывайте программу файлом start.' 'Green'
if (Ask 'Открыть её сейчас?') { & (Join-Path $root 'start.bat') }
exit 0
