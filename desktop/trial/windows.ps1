# Окна указанного процесса: заголовок, место, видимость, поверх всех ли.
param([int]$Id)
Add-Type @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class W {
  public delegate bool P(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(P p, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Ri, B; }
  public static List<string> List(uint id) {
    SetProcessDPIAware(); var o = new List<string>(); var f = GetForegroundWindow();
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == id && IsWindowVisible(h)) { var t = new StringBuilder(200); GetWindowText(h, t, 200); var c = new StringBuilder(200); GetClassName(h, c, 200); R r; GetWindowRect(h, out r); o.Add((f == h ? "* " : "  ") + t + " | " + c + " | " + r.L + "," + r.T + " " + (r.Ri - r.L) + "x" + (r.B - r.T)); } return true; }, IntPtr.Zero);
    return o; }
}
'@
[Console]::OutputEncoding = [Text.Encoding]::UTF8
[W]::List($Id)
