# Checks closing, reopening and quitting with real Windows messages, on a separate desktop, so nothing shows on the user's screens.
# powershell -NoProfile -File tray-check.ps1 <exe> <arguments as one string> <steps: comma list of wait, close, minimise, open, quit>
param([string]$Exe, [string]$Arguments, [string]$Steps)
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text; using System.Threading;
public static class TrayCheck {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct SI { public int cb; public string r; public string desktop; public string title; public int x, y, w, h, cx, cy, fill, flags; public short show, r2; public IntPtr r3, i, o, e; }
  [StructLayout(LayoutKind.Sequential)] struct PI { public IntPtr process, thread; public int pid, tid; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateDesktopW(string n, IntPtr a, IntPtr b, int f, uint access, IntPtr s);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr d);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcessW(string a, StringBuilder c, IntPtr p, IntPtr t, bool inherit, int flags, IntPtr env, string dir, ref SI si, out PI pi);
  [DllImport("kernel32.dll")] static extern int WaitForSingleObject(IntPtr h, int ms);
  [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr h, int code);
  delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumDesktopWindows(IntPtr d, Each e, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr h, uint m, IntPtr w, IntPtr l);
  static IntPtr desk; static string name;
  static PI Start(string exe, string args) {
    SI si = new SI(); si.cb = Marshal.SizeOf(typeof(SI)); si.desktop = "WinSta0\\" + name; PI pi;
    if (!CreateProcessW(exe, new StringBuilder("\"" + exe + "\" " + args), IntPtr.Zero, IntPtr.Zero, false, 0x08000000, IntPtr.Zero, null, ref si, out pi)) throw new Exception("CreateProcess failed: " + Marshal.GetLastWin32Error());
    return pi;
  }
  static IntPtr main;
  static string Look(int pid) {
    var found = new List<string>();
    EnumDesktopWindows(desk, (h, l) => { int p; GetWindowThreadProcessId(h, out p); if (p != pid || !IsWindowVisible(h)) return true;
      var c = new StringBuilder(200); var t = new StringBuilder(200); GetClassNameW(h, c, 200); GetWindowTextW(h, t, 200);
      if (t.ToString() == "Game Library") main = h;
      found.Add(c + " '" + t + "'" + (IsIconic(h) ? " minimised" : "") + (IsZoomed(h) ? " maximised" : "")); return true; }, IntPtr.Zero);
    return found.Count == 0 ? "no windows" : String.Join("; ", found.ToArray());
  }
  public static void Run(string exe, string args, string steps) {
    name = "gamelib-tray-" + System.Diagnostics.Process.GetCurrentProcess().Id;
    desk = CreateDesktopW(name, IntPtr.Zero, IntPtr.Zero, 0, 0x10000000, IntPtr.Zero);
    if (desk == IntPtr.Zero) throw new Exception("CreateDesktop failed: " + Marshal.GetLastWin32Error());
    PI app = Start(exe, args);
    Thread.Sleep(9000);
    Console.WriteLine("started: " + Look(app.pid));
    foreach (string step in steps.Split(',')) {
      if (step == "close") PostMessageW(main, 0x10, IntPtr.Zero, IntPtr.Zero);
      if (step == "minimise") PostMessageW(main, 0x112, (IntPtr)0xF020, IntPtr.Zero);
      if (step == "open") Start(exe, args.Replace("--startup", ""));
      if (step == "startup") Start(exe, args + " --startup");
      if (step == "quit") Start(exe, args + " --quit");
      bool ended = WaitForSingleObject(app.process, 4000) == 0;
      Console.WriteLine(step + ": " + (ended ? "ended" : "running, " + Look(app.pid)));
      if (ended) break;
    }
    if (WaitForSingleObject(app.process, 0) != 0) { TerminateProcess(app.process, 1); Console.WriteLine("still running, so it was stopped"); }
    CloseDesktop(desk);
  }
}
'@
[TrayCheck]::Run($Exe, $Arguments, $Steps)
