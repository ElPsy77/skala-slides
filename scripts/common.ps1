# Общее для установки и обновления: папка данных, вопросы человеку, закрытие открытой программы.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$env:PYTHONUTF8 = '1'

$root = Split-Path -Parent $PSScriptRoot
$data = if ($env:SKALA_HOME) { $env:SKALA_HOME } else { Join-Path $env:USERPROFILE 'SkalaSlides' }
$env:SKALA_HOME = $data
$env:PYTHONPYCACHEPREFIX = Join-Path $data 'cache\pyc'

function Say([string]$text, [string]$color = 'Gray') { Write-Host "  $text" -ForegroundColor $color }

# Окно остаётся открытым, пока человек не прочитает, чем всё закончилось.
function Finish([string]$text, [int]$code) {
    Write-Host ''
    Say $text $(if ($code) { 'Yellow' } else { 'Green' })
    if (-not $Quiet) { Write-Host ''; Read-Host '  Нажмите Enter, чтобы закрыть окно' | Out-Null }
    exit $code
}

# Да по умолчанию: достаточно нажать Enter.
function Ask([string]$question) {
    if ($Quiet) { return $false }
    return (Read-Host "  $question [Enter - да, н - нет]") -notmatch '^\s*[нНnN]'
}

function Get-App {
    $port = if ($env:SKALA_PORT) { [int]$env:SKALA_PORT } else { 8765 }
    $probe = New-Object Net.Sockets.TcpClient
    try {
        if (-not $probe.ConnectAsync('127.0.0.1', $port).Wait(700)) { return $null }
        $status = Invoke-RestMethod "http://127.0.0.1:$port/api/status" -TimeoutSec 3
        if ($status.app -eq 'skala-slides' -and $status.home -eq $data) { return "http://127.0.0.1:$port" }
    } catch { } finally { $probe.Dispose() }
    return $null
}

# Открытая программа держит свои файлы, заменить их нельзя. Презентации к этому времени уже сохранены.
function Close-App {
    $app = Get-App
    if (-not $app) { return }
    if (-not $Quiet -and -not (Ask 'Программа сейчас открыта, её нужно закрыть. Презентации сохранены. Закрыть?')) { Finish 'Закройте программу и запустите этот файл ещё раз.' 1 }
    try { Invoke-RestMethod "$app/api/quit" -Method Post | Out-Null } catch { }
    for ($i = 0; $i -lt 40 -and (Get-App); $i++) { Start-Sleep -Milliseconds 300 }
    if (Get-App) { Finish 'Программа не закрылась. Закройте её сами: на главной странице меню «⋯», «Завершить работу».' 1 }
}
