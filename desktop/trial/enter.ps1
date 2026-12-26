# Нажимает «Сохранить» в окне Windows, которое открыла пробная программа. -Cancel: нажимает «Отмена».
param([switch]$Cancel, [Parameter(Mandatory)][string]$Root)
Add-Type @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class D {
  public delegate bool P(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(P p, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  public static IntPtr Find(int id, out string title) { IntPtr r = IntPtr.Zero; string t = "";
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p != id || !IsWindowVisible(h)) return true; var c = new StringBuilder(100); GetClassName(h, c, 100); if (c.ToString() != "#32770") return true; var s = new StringBuilder(200); GetWindowText(h, s, 200); r = h; t = s.ToString(); return false; }, IntPtr.Zero);
    title = t; return r; }
}
'@
[Console]::OutputEncoding = [Text.Encoding]::UTF8
foreach ($i in 1..80) {
  foreach ($p in Get-Process Skala -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$Root\*" }) {
    $title = ''; $h = [D]::Find($p.Id, [ref]$title)
    if ($h -ne [IntPtr]::Zero) { Start-Sleep -Milliseconds 700; [void][D]::PostMessage($h, 0x111, [IntPtr]$(if ($Cancel) { 2 } else { 1 }), [IntPtr]::Zero); "окно Windows «$title» нажато"; exit }
  }
  Start-Sleep -Milliseconds 100
}
'окна сохранения нет'
