// The windows on the screen, from the front to the back. For the apps that stay visible in focus mode, and for the list to choose them from.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

static class OpenWindows {
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern IntPtr GetTopWindow(IntPtr parent);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, uint which);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr window);
  [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr window, int index);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr window, StringBuilder name, int size);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr window, StringBuilder text, int size);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int what, out int value, int size);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int what, out Rect value, int size);
  /// Of focus-screen.ts. The black itself hides nothing here.
  const string Black = "Game Library focus mode";
  const int Through = 0x20, Tool = 0x80, Unfocused = 0x08000000;

  static readonly Dictionary<uint, string> names = new Dictionary<uint, string>();
  static int namesAt;

  /// `windows <1 when the game is still on the screen>`, and then for each window `;<k for an app to keep, o for another> <1 with round corners> <x> <y> <width> <height>`.
  /// It ends with the last window to keep, because what is behind that hides nothing.
  public static string Line(uint game, HashSet<string> keep) {
    // Another program can get the number of one that ended.
    if (Environment.TickCount - namesAt > 5000) { names.Clear(); namesAt = Environment.TickCount; }
    bool playing = false;
    int end = 0;
    var line = new StringBuilder();
    foreach (var window in All()) {
      Rect r;
      if (IsIconic(window) || Cloaked(window) || DwmGetWindowAttribute(window, 9, out r, 16) != 0 || r.R - r.L < 2 || r.B - r.T < 2) continue;
      uint pid = Front.Owner(window);
      if (pid == game) playing = true;
      int extra = GetWindowLongW(window, -20);
      // Clicks go through these, as with the overlays of graphics drivers. Most cover the whole display and show nothing.
      if ((extra & Through) != 0 || Desktop(window)) continue;
      var title = Title(window);
      if (title == Black) continue;
      bool kept = keep.Contains(Name(pid));
      if (!kept && title == "" && (extra & (Tool | Unfocused)) != 0) continue;
      bool round = !IsZoomed(window) && (GetWindowLongW(window, -16) & 0x40000) != 0;
      line.Append(kept ? ";k" : ";o").Append(round ? " 1 " : " 0 ").Append(r.L + " " + r.T + " " + (r.R - r.L) + " " + (r.B - r.T));
      if (kept) end = line.Length;
    }
    return "windows " + (playing ? "1" : "0") + line.ToString(0, end);
  }

  /// One line for each open app: `<file>|<name>`.
  public static void Apps(TextWriter output) {
    var told = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    foreach (var window in All()) {
      if (Cloaked(window) || (GetWindowLongW(window, -20) & Tool) != 0 || GetWindow(window, 4) != IntPtr.Zero || Desktop(window)) continue;
      var title = Title(window);
      if (title == "" || title == Black) continue;
      var path = Programs.File(Front.Owner(window));
      var file = path.Substring(path.LastIndexOf('\\') + 1);
      if (file == "" || !told.Add(file)) continue;
      string name = null;
      try { name = FileVersionInfo.GetVersionInfo(path).FileDescription; } catch (Exception) { }
      output.WriteLine(file + "|" + (string.IsNullOrWhiteSpace(name) ? title : name).Replace('\r', ' ').Replace('\n', ' ').Trim());
    }
    output.Flush();
  }

  static IEnumerable<IntPtr> All() {
    var window = GetTopWindow(IntPtr.Zero);
    // The order can change on the way, so there is an end to it.
    for (int i = 0; i < 5000 && window != IntPtr.Zero; i++) {
      if (IsWindowVisible(window)) yield return window;
      window = GetWindow(window, 2);
    }
  }

  static string Name(uint pid) {
    string name;
    if (names.TryGetValue(pid, out name)) return name;
    var path = Programs.Image(pid);
    return names[pid] = path.Substring(path.LastIndexOf('\\') + 1).ToLowerInvariant();
  }

  /// Windows keeps the windows of other virtual desktops and of sleeping Store apps "visible".
  static bool Cloaked(IntPtr window) { int value; return DwmGetWindowAttribute(window, 14, out value, 4) == 0 && value != 0; }

  /// The desktop and the taskbar belong to the same program as the folders.
  static bool Desktop(IntPtr window) {
    var name = new StringBuilder(64);
    GetClassNameW(window, name, name.Capacity);
    var text = name.ToString();
    return text == "Progman" || text == "WorkerW" || text.StartsWith("Shell_");
  }

  static string Title(IntPtr window) {
    var text = new StringBuilder(256);
    GetWindowTextW(window, text, text.Capacity);
    return text.ToString();
  }
}
