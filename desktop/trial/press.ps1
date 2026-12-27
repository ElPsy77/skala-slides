# Нажимает кнопку в окне Windows, которое показала пробная программа: «Сохранить как» или простое сообщение. Печатает всё, что в нём написано.
param([Parameter(Mandatory)][string]$Root, [int]$Button = 1)
$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class D {
  delegate bool P(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(P p, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr w, P p, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr h, int id);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  static string Class(IntPtr h) { var s = new StringBuilder(100); GetClassName(h, s, 100); return s.ToString(); }
  static string Text(IntPtr h) { var s = new StringBuilder(2000); GetWindowText(h, s, 2000); return s.ToString(); }
  public static IntPtr Find(int id) { IntPtr r = IntPtr.Zero;
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p != id || !IsWindowVisible(h) || Class(h) != "#32770") return true; r = h; return false; }, IntPtr.Zero); return r; }
  // У сообщения с единственной кнопкой «ОК» её номер 2, как у «Отмены».
  public static void Press(IntPtr h, int id) { PostMessage(h, 0x111, (IntPtr)(GetDlgItem(h, id) == IntPtr.Zero ? 2 : id), IntPtr.Zero); }
  public static string Words(IntPtr w) { var s = new StringBuilder(Text(w)); EnumChildWindows(w, (h, l) => { if (Text(h) != "") s.Append("\n").Append(Text(h)); return true; }, IntPtr.Zero); return s.ToString(); }
}
'@
foreach ($i in 1..200) {
  foreach ($p in Get-Process Skala -ErrorAction Ignore | Where-Object { $_.Path -like "$Root\*" }) {
    $h = [D]::Find($p.Id)
    if ($h -ne [IntPtr]::Zero) { Start-Sleep -Milliseconds 700; [D]::Words($h); [D]::Press($h, $Button); exit }
  }
  Start-Sleep -Milliseconds 100
}
throw 'окна с кнопками нет'
