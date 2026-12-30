// Tells the performance overlay what only Windows' own functions and the shared memory of other programs can tell.
// It reads. All that it changes is the line that RivaTuner draws, and with `--profile` one file, through Windows. It opens no game and needs no rights. C# 5, for the compiler that comes with Windows.
//
// It writes one line for each piece of news, in UTF-8:
//   front <pid> <1 when it fills its display> <x> <y> <width> <height>     or `front -`
//   program <pid> <start, in ms since 1970, or ->|<file>      the program in front, always before its first `front`
//   apps <1 when RivaTuner is open>|<pid> <what it draws with, in hexadecimal, or -> <file>|...      the programs that RivaTuner is in, and the last one that filled its display, with `-` when it is not in there
//   drawn <0 or 1>                               after `draw`: whether RivaTuner has the line
//   rt <pid> <frame time in µs> ...|<program>        frames of a game that RivaTuner is in, the oldest first
//   reflex <pid> <input> <simulation starts> <present starts> <graphics card ends> <frame time>      a new frame, in µs
//   heat <source> <°C>     or `heat -`               the processor
//   card <vendor> <bus> <device> <function>          the graphics card that the game is on, vendor in hexadecimal
//   windows <0 or 1>;...                         after `keep`: where the apps to keep are. See Windows.cs
//   key <id>                                     after `keys`: one of those shortcuts was pressed
//   steam <id>                                   with `--steam`: the game that Steam counts as open, 0 for none
//   watching <0 or 1>                            with `--keys`: whether a window fills its display
//   gpu <source> <use> <°C> <W> <MHz> <fan %> <MB>   with `-` for what the source does not know
//
// It hears, also in lines:
//   game <pid>       the game that is measured, 0 for none
//   draw <base64>    the line for RivaTuner to draw in the game, or `-` for none. See Osd.cs
//   pace <ms>        how often to look
//   cards <0 or 1>   whether to send `gpu`
//   keep <pid> <program>|<program>...   the game, and the apps that stay visible in focus mode, in small letters. `keep 0` ends it
//   keys <id>:<1 Alt, 2 Ctrl, 4 Shift, 8 Windows, added up>:<key> ...   the shortcuts to look for. See Keys.cs
//
// Its argument is the name of the recording. With `--front` instead, it says only `program` and `front`, and has no recording. With `--keys`, it says only `watching` and `key`. With `--steam`, it says only `steam`. With `--apps`, it lists the open apps and ends. With `--pads`, it says `pads <0 or 1>`, whether a game controller is connected, and ends. With `--ask` or `--end`, it closes a game, and ends. See Close.cs. With `--start` it starts a program of an automation, and with `--tree` it lists what that started, and ends. See Start.cs. With `--hdr`, it answers about HDR. See Hdr.cs. With `--profile`, it changes RivaTuner's settings for one game, and ends. See Profile.cs
//
// It ends when nobody listens, or when its input closes. Then it also ends the recording, which would go on after a crash of the app.
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

static class Program {
  static volatile uint game;
  static volatile int pace = 100;
  static string front;
  static uint frontOf;
  /// The last program that filled its display.
  static uint filled;
  static volatile bool cards;
  /// The game and the names, replaced together.
  static volatile Tuple<uint, HashSet<string>> keep;

  static int Main(string[] args) {
    if (args.Length == 0) return 2;
    var output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { NewLine = "\n" };
    if (args[0] == "--profile") return Profile.Run(args, output);
    if (args[0] == "--ask" || args[0] == "--end") return Close.Run(args, output);
    if (args[0] == "--start") return Start.Run(args, output);
    if (args[0] == "--tree") return Start.Tree(args, output);
    if (args.Length != 1) return 2;
    if (args[0] == "--front") return OnlyFront(output);
    if (args[0] == "--keys") {
      new Thread(() => { Hear(); Environment.Exit(0); }) { IsBackground = true }.Start();
      return Keys.Watch(output);
    }
    if (args[0] == "--steam") {
      new Thread(() => { Hear(); Environment.Exit(0); }) { IsBackground = true }.Start();
      return Steam.Watch(output);
    }
    if (args[0] == "--hdr") return Hdr.Run(output);
    if (args[0] == "--apps") { OpenWindows.Apps(output); return 0; }
    if (args[0] == "--pads") { output.WriteLine("pads " + (Pads.Any() ? 1 : 0)); output.Flush(); return 0; }
    var trace = new Trace(args[0]);
    new Thread(() => { Hear(); Osd.End(); trace.Control(Trace.Stop); Environment.Exit(0); }) { IsBackground = true }.Start();
    var windowsCards = new Cards();
    long heatAt = 0, osdAt = 0, appsAt = 0, cardAt = 0, gpuAt = 0;
    uint cardOf = 0;
    string card = null;
    try {
      while (true) {
        long now = Environment.TickCount & int.MaxValue;
        TellFront(output);
        if (Due(ref osdAt, now, 2000, false)) Osd.Again();
        Write(output, Osd.News());
        Rivatuner.Frames(output);
        Write(output, Apps.News(filled, Due(ref appsAt, now, 2000, false)));
        if (Due(ref heatAt, now, 1000, false)) output.WriteLine(Heat.Line());
        uint pid = game;
        if (Due(ref cardAt, now, 2000, pid != cardOf)) {
          cardOf = pid;
          var on = windowsCards.Choose(pid);
          if (on != card && on != null) output.WriteLine(card = on);
        }
        if (cards && Due(ref gpuAt, now, 500, false)) {
          Write(output, Afterburner.Gpu(windowsCards.Address));
          Write(output, windowsCards.Read());
        }
        output.Flush();
        trace.Control(Trace.Flush);
        Thread.Sleep(pace);
      }
    } catch (IOException) {
      Osd.End();
      trace.Control(Trace.Stop);
      return 0;
    }
  }

  static int OnlyFront(TextWriter output) {
    new Thread(() => { Hear(); Environment.Exit(0); }) { IsBackground = true }.Start();
    string windows = null;
    Tuple<uint, HashSet<string>> told = null;
    try {
      while (true) {
        TellFront(output);
        var kept = keep;
        // A new question always gets an answer.
        if (kept != told) windows = null;
        told = kept;
        if (kept != null) {
          var line = OpenWindows.Line(kept.Item1, kept.Item2);
          if (line != windows) output.WriteLine(windows = line);
        }
        output.Flush();
        // The hole in the black has to follow a window that is dragged.
        Thread.Sleep(kept == null ? 200 : 40);
      }
    } catch (IOException) {
      return 0;
    }
  }

  static void TellFront(TextWriter output) {
    uint pid;
    var window = Front.Look(out pid);
    if (window == front) return;
    if (pid != 0 && pid != frontOf) output.WriteLine(Programs.Line(pid));
    frontOf = pid;
    // The desktop does too, on the way from a game to this app.
    if (window.StartsWith("front " + pid + " 1 ") && !Programs.Image(pid).EndsWith("\\explorer.exe", StringComparison.OrdinalIgnoreCase)) filled = pid;
    output.WriteLine(front = window);
  }

  static void Write(TextWriter output, string line) { if (line != null) output.WriteLine(line); }

  /// The first time at once. The clock starts again at 0 after some weeks.
  static bool Due(ref long at, long now, int every, bool force) {
    if (!force && at != 0 && now >= at - every && now < at) return false;
    at = now + every;
    return true;
  }

  static void Hear() {
    var input = new StreamReader(Console.OpenStandardInput());
    for (string line; (line = input.ReadLine()) != null; ) {
      uint value;
      if (line.StartsWith("keys")) { Keys.Hear(line.Substring(4)); continue; }
      if (line.StartsWith("keep ")) {
        var parts = line.Split(new[] { ' ' }, 3);
        keep = parts.Length == 3 && uint.TryParse(parts[1], out value) ? Tuple.Create(value, new HashSet<string>(parts[2].Split('|'))) : null;
        continue;
      }
      if (line.StartsWith("draw ")) { Osd.Draw(line.Substring(5)); continue; }
      var words = line.Split(' ');
      if (words.Length != 2 || !uint.TryParse(words[1], out value)) continue;
      if (words[0] == "game") game = value;
      else if (words[0] == "pace") pace = (int)Math.Max(50, Math.Min(1000, value));
      else if (words[0] == "cards") cards = value == 1;
    }
  }
}

static class Front {
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] struct Info { public int Size; public Rect Screen, Work; public uint Flags; }
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr window, StringBuilder name, int size);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowExW(IntPtr parent, IntPtr after, string name, string title);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr window);
  [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr window, int index);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr window, uint flags);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr monitor, ref Info info);

  /// Windows puts Store apps in a window of its own. The app is inside it.
  public static uint Owner(IntPtr window) {
    uint pid, owner;
    GetWindowThreadProcessId(window, out pid);
    var name = new StringBuilder(64);
    if (GetClassNameW(window, name, name.Capacity) > 0 && name.ToString() == "ApplicationFrameWindow") {
      var inside = FindWindowExW(window, IntPtr.Zero, "Windows.UI.Core.CoreWindow", null);
      if (inside != IntPtr.Zero && GetWindowThreadProcessId(inside, out owner) != 0) return owner;
    }
    return pid;
  }

  public static string Look(out uint pid) {
    var window = GetForegroundWindow();
    pid = 0;
    Rect r;
    var info = new Info { Size = Marshal.SizeOf(typeof(Info)) };
    if (window == IntPtr.Zero || GetWindowThreadProcessId(window, out pid) == 0 || !GetWindowRect(window, out r) || !GetMonitorInfo(MonitorFromWindow(window, 2), ref info)) {
      pid = 0;
      return "front -";
    }
    pid = Owner(window);
    var s = info.Screen;
    // Without a taskbar, a maximised window also fills the display. One with a title bar is no game in full screen.
    bool titled = IsZoomed(window) && (GetWindowLongW(window, -16) & 0xC00000) == 0xC00000;
    bool full = !titled && r.L <= s.L && r.T <= s.T && r.R >= s.R && r.B >= s.B;
    return "front " + pid + (full ? " 1 " : " 0 ") + r.L + " " + r.T + " " + (r.R - r.L) + " " + (r.B - r.T);
  }
}

/// PresentMon's recording. A flush makes Windows hand over the frames at once. On its own, Windows does so only once a second.
class Trace {
  public const uint Stop = 1, Flush = 3;
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] static extern uint ControlTraceW(ulong handle, string name, IntPtr properties, uint code);
  const int Size = 2168;
  readonly string session;

  public Trace(string session) { this.session = session; }

  public void Control(uint code) {
    var properties = Marshal.AllocHGlobal(Size);
    // EVENT_TRACE_PROPERTIES is 120 bytes, and has room for two names after it.
    for (int i = 0; i < Size; i += 4) Marshal.WriteInt32(properties, i, 0);
    Marshal.WriteInt32(properties, 0, Size);
    Marshal.WriteInt32(properties, 112, 120);
    Marshal.WriteInt32(properties, 116, 1144);
    ControlTraceW(0, session, properties, code);
    Marshal.FreeHGlobal(properties);
  }
}
