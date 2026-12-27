# Команда для владельца слово в слово. Подменены только ввод пароля, браузер и ожидание Enter. Ключи пробные, на экран не выводятся.
$ErrorActionPreference = 'Stop'
$line = [IO.File]::ReadAllText("$PSScriptRoot\line.txt", [Text.Encoding]::UTF8).Trim()
$env:USERPROFILE = Join-Path $env:RUNNER_TEMP "человек $($PSVersionTable.PSVersion.Major)"
New-Item -ItemType Directory -Force $env:USERPROFILE | Out-Null
$stub = Join-Path $env:RUNNER_TEMP 'stub'; New-Item -ItemType Directory -Force $stub | Out-Null
$real = (Get-Command npx.cmd).Source
$global:key = "$env:USERPROFILE\skala-key\skala.key"
function global:Start-Process($u) { Write-Host "ОТВЕТ: открыта страница $u" }
function global:Read-Host($p) {
  Write-Host "ОТВЕТ: подсказка: $p"
  $now = (Get-Clipboard -Raw).Trim()
  Write-Host "ОТВЕТ: в буфере закрытая часть: $($now -eq [IO.File]::ReadAllText($global:key).Trim()), знаков $($now.Length)"
}
$path = $env:PATH; $ErrorActionPreference = 'Continue'
foreach ($try in 'первый раз', 'поверх прежнего') {
  Set-Content -Encoding ascii "$stub\npx.cmd" "@call `"$real`" %* --ci -p proba"
  $env:PATH = "$stub;$path"
  $before = if (Test-Path "$key.pub") { [IO.File]::ReadAllText("$key.pub") }
  $said = Invoke-Expression $line
  $after = [IO.File]::ReadAllText("$key.pub").Trim(); $clip = (Get-Clipboard -Raw).Trim()
  Write-Host "ОТВЕТ: $try, PowerShell $($PSVersionTable.PSVersion): $(@($said)[-1]); в буфере открытая строка: $($clip -eq $after), знаков $($clip.Length), ключ новый: $($before -ne $after)"
}
Set-Content -Encoding ascii "$stub\npx.cmd" "@exit /b 1"
Set-Clipboard 'прежнее'; $said = Invoke-Expression $line
Write-Host "ОТВЕТ: пароли не совпали: $(@($said)[-1]); буфер не тронут: $((Get-Clipboard -Raw).Trim() -eq 'прежнее')"
$env:PATH = $path
