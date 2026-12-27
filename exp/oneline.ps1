# Команда для владельца слово в слово. Подменён только ввод пароля. Ключ пробный.
$line = [IO.File]::ReadAllText("$PSScriptRoot\line.txt", [Text.Encoding]::UTF8).Trim()
$env:USERPROFILE = Join-Path $env:RUNNER_TEMP "проба $($PSVersionTable.PSVersion.Major)"
New-Item -ItemType Directory -Force $env:USERPROFILE | Out-Null
$stub = Join-Path $env:RUNNER_TEMP 'stub'; New-Item -ItemType Directory -Force $stub | Out-Null
$real = (Get-Command npx.cmd).Source; $path = $env:PATH; $key = "$env:USERPROFILE\skala-key\skala.key"
& $real --yes "@tauri-apps/cli@2" signer generate --ci -p proba -w $key | Out-Null
foreach ($word in 'proba', 'ne-tot') {
  Set-Content -Encoding ascii "$stub\npx.cmd" "@call `"$real`" %* -p $word"
  $env:PATH = "$stub;$path"; Set-Clipboard 'прежнее'
  $said = Invoke-Expression $line; $clip = (Get-Clipboard -Raw).Trim(); $env:PATH = $path
  Write-Host "ОТВЕТ: PowerShell $($PSVersionTable.PSVersion.Major), пароль $(if ($word -eq 'proba') {'верный'} else {'неверный'}): $(@($said)[-1]); в буфере знаков: $($clip.Length)"
  if ($word -eq 'proba') { Write-Host "ОТВЕТ: ПОДПИСЬ $clip"; Write-Host "ОТВЕТ: ОТКРЫТЫЙ $([IO.File]::ReadAllText("$key.pub").Trim())" }
}
$global:LASTEXITCODE = 0
