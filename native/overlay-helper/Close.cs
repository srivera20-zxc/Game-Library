// Closes a game, after the user has said so in the app.
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;

static class Close {
  [DllImport("user32.dll", SetLastError = true)] static extern bool PostMessageW(IntPtr window, uint message, IntPtr a, IntPtr b);
  const uint WmClose = 0x10;

  /// `--ask <pid>...` does what the X of a window does, and opens no program. `--end <pid>...` ends them, as Task Manager does. Says `closed <how many>`.
  public static int Run(string[] args, TextWriter output) {
    var pids = new HashSet<uint>();
    for (int i = 1; i < args.Length; i++) {
      uint pid;
      if (!uint.TryParse(args[i], out pid) || pid < 8) return 2;
      pids.Add(pid);
    }
    int done = 0;
    if (args[0] == "--ask") {
      foreach (var window in OpenWindows.Unowned()) if (pids.Contains(Front.Owner(window)) && PostMessageW(window, WmClose, IntPtr.Zero, IntPtr.Zero)) done++;
    } else foreach (var pid in pids) {
      try { using (var program = Process.GetProcessById((int)pid)) program.Kill(); done++; }
      catch (ArgumentException) { done++; }
      catch (InvalidOperationException) { done++; }
      catch (Win32Exception) { }
    }
    output.WriteLine("closed " + done);
    output.Flush();
    return 0;
  }
}
