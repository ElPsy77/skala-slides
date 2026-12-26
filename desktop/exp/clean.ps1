# Опыт: Windows, где нет ни Python, ни Visual C++. Ставит программу настоящим установщиком и распознаёт песню.
$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [Text.Encoding]::UTF8
"Система: $([Environment]::OSVersion.Version)"
"Python: $([bool](Get-Command python, py -ErrorAction Ignore))"
foreach ($n in 'vcruntime140.dll', 'vcruntime140_1.dll', 'msvcp140.dll') { "${n}: $(Test-Path "$env:SystemRoot\System32\$n")" }

$p = Start-Process C:\in\Skala-Setup-x64.exe '/S' -Wait -PassThru
"Установщик закончил, код $($p.ExitCode)"
$root = "$env:LOCALAPPDATA\Programs\Skala"
Get-Content "$root\state.json" -Encoding UTF8 -Raw
"Ярлык в меню «Пуск»: $(Test-Path "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Скала.lnk")"
$p = Start-Process "$root\Skala.exe" '--close' -Wait -PassThru
"Запускатель отвечает, код $($p.ExitCode)"

$data = 'C:\данные'; New-Item -ItemType Directory $data -Force | Out-Null
Copy-Item C:\in\models "$data\models" -Recurse
$env:SKALA_HOME = $data; $env:SKALA_SHELL = '1'; $env:SKALA_STAY = '1'
$server = (Get-ChildItem "$root\versions\*\server\skala-server.exe").FullName
$s = Start-Process $server '--no-browser' -PassThru
$base = 'http://127.0.0.1:8765'
foreach ($i in 1..120) { try { $status = Invoke-RestMethod "$base/api/status" -TimeoutSec 3; if ($status.asr) { break } } catch { if ($s.HasExited) { throw "сервер закрылся, код $($s.ExitCode)" } }; Start-Sleep -Milliseconds 500 }
"Сервер $($status.version), распознавание: $($status.asr | ConvertTo-Json -Compress)"
$audio = curl.exe -s -F 'file=@C:\in\song.ogg' "$base/api/audio" | ConvertFrom-Json
$job = Invoke-RestMethod "$base/api/transcribe" -Method Post -ContentType 'application/json' -Body (@{ audio = $audio.id; language = 'kk' } | ConvertTo-Json)
while ($job.status -in 'queued', 'running') { Start-Sleep 1; $job = Invoke-RestMethod "$base/api/jobs/$($job.id)" }
if ($job.status -ne 'done') { throw "распознавание: $($job.error)" }
"Распознано слов: $($job.result.words.Count) за $($job.result.seconds) с, $($job.result.device)"
Invoke-RestMethod "$base/api/quit" -Method Post | Out-Null
if (-not $s.WaitForExit(15000)) { throw 'сервер не закрылся' }
'Сервер закрылся сам. Всё в порядке.'
