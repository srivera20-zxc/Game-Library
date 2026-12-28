// Which game Steam counts as open. Steam keeps its number in the registry, and Windows says when that changes, so nobody has to ask.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using Microsoft.Win32;
using Microsoft.Win32.SafeHandles;

static class Steam {
  [DllImport("advapi32.dll")] static extern int RegNotifyChangeKeyValue(SafeRegistryHandle key, bool below, uint what, SafeHandle signal, bool later);
  const uint Values = 4;

  public static int Watch(TextWriter output) {
    using (var key = Registry.CurrentUser.OpenSubKey(@"Software\Valve\Steam"))
    using (var signal = new AutoResetEvent(false)) {
      if (key == null) return 1;
      int? told = null;
      try {
        while (true) {
          // Asked before reading, so that no change falls in between.
          if (RegNotifyChangeKeyValue(key.Handle, false, Values, signal.SafeWaitHandle, true) != 0) return 1;
          int app = key.GetValue("RunningAppID") as int? ?? 0;
          if (app != told) {
            output.WriteLine("steam " + app);
            output.Flush();
            told = app;
          }
          signal.WaitOne();
        }
      } catch (IOException) {
        return 0;
      }
    }
  }
}
