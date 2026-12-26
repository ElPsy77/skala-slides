# Удаление на поддельной папке данных: тихое, окно без галочек, окно с галочками. Настоящие данные не участвуют: SKALA_HOME ведёт во временную папку.
param([Parameter(Mandatory)][string]$Setup, [Parameter(Mandatory)][string]$Dir)
$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class U { public delegate bool P(IntPtr h, IntPtr l);
 [DllImport("user32.dll")] static extern bool EnumWindows(P p, IntPtr l); [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr w, P p, IntPtr l);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n); [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l); [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l); [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr h, int id);
 static string T(IntPtr h) { var s = new StringBuilder(500); GetWindowText(h, s, 500); return s.ToString(); }
 public static IntPtr Top(string part) { IntPtr r = IntPtr.Zero; EnumWindows((h, l) => { if (IsWindowVisible(h) && T(h).Contains(part)) { r = h; return false; } return true; }, IntPtr.Zero); return r; }
 public static IntPtr Child(IntPtr w, string part) { IntPtr r = IntPtr.Zero; EnumChildWindows(w, (h, l) => { if (T(h).Contains(part)) { r = h; return false; } return true; }, IntPtr.Zero); return r; } }
'@
function Case($name, $ticks) {
  $data = Join-Path ([IO.Path]::GetTempPath()) "скала данные $([guid]::NewGuid().ToString('N').Substring(0,6))"; $env:SKALA_HOME = $data
  foreach ($d in 'projects','audio','assets','trash','models','gpu','backups','update-copies','webview','updates') { New-Item -ItemType Directory "$data\$d" -Force | Out-Null; 'x' | Set-Content "$data\$d\файл.txt" }; '{}' | Set-Content "$data\desktop.json"
  Start-Process $setup "/S /D=$dir" -Wait
  if ($null -eq $ticks) { Start-Process "$dir\uninstall.exe" '/S' } else {
    Start-Process "$dir\uninstall.exe"
    foreach ($i in 1..100) { $w = [U]::Top('Удаление «Скалы»'); if ($w -ne [IntPtr]::Zero -and [U]::Child($w, 'настройки программы') -ne [IntPtr]::Zero) { break }; Start-Sleep -Milliseconds 100 }
    Start-Sleep -Milliseconds 500
    foreach ($t in $ticks) { [void][U]::SendMessage([U]::Child($w, $t), 0xF5, [IntPtr]0, [IntPtr]0) }
    [void][U]::PostMessage($w, 0x111, [IntPtr]1, [U]::GetDlgItem($w, 1))
  }
  foreach ($i in 1..80) { if (-not (Test-Path $dir)) { break }; Start-Sleep -Milliseconds 250 }
  Start-Sleep -Milliseconds 500; $w = [U]::Top('Удаление «Скалы»'); if ($w -ne [IntPtr]::Zero) { [void][U]::PostMessage($w, 0x111, [IntPtr]1, [IntPtr]0) }
  "${name}: осталось " + ((Get-ChildItem $data -Name | Sort-Object) -join ', ')
  Remove-Item $data -Recurse -Force
}
Case 'тихо' $null
Case 'окно, галочки не тронуты' @()
Case 'окно, отмечены модель и настройки' @('модель распознавания', 'настройки программы')
