// Turns HDR on and off, for `--hdr`. It answers one line of input at a time and ends when its input closes, so it cannot outlive the app.
// Struct layouts and bits follow wingdi.h in the Windows SDK.
//
// Commands: `displays`, `processes`, `hdr on <display id>`, `hdr off <display id>`.
// Every answer ends with a line that is `.` or, on failure, `!` and a reason.
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

static partial class Hdr {
  [StructLayout(LayoutKind.Sequential)] struct Luid { public uint Low; public int High; }
  [StructLayout(LayoutKind.Sequential)] struct Source { public Luid Adapter; public uint Id, Mode, Status; }
  [StructLayout(LayoutKind.Sequential)] struct Target { public Luid Adapter; public uint Id, Mode, Technology, Rotation, Scaling, RateTop, RateBottom, ScanLine; public int Available; public uint Status; }
  [StructLayout(LayoutKind.Sequential)] struct Route { public Source Source; public Target Target; public uint Flags; }
  [StructLayout(LayoutKind.Explicit, Size = 64)] struct Mode { [FieldOffset(0)] public uint Type; [FieldOffset(16)] public uint Width; [FieldOffset(20)] public uint Height; [FieldOffset(28)] public int X; [FieldOffset(32)] public int Y; }
  [StructLayout(LayoutKind.Sequential)] struct Header { public uint Type, Size; public Luid Adapter; public uint Id; }
  [StructLayout(LayoutKind.Sequential)] struct Color { public Header Header; public uint Bits, Encoding, Depth; }
  [StructLayout(LayoutKind.Sequential)] struct Color2 { public Header Header; public uint Bits, Encoding, Depth, ActiveMode; }
  [StructLayout(LayoutKind.Sequential)] struct Switch { public Header Header; public uint On; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Name {
    public Header Header; public uint Flags, Technology; public ushort Maker, Product; public uint Connector;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string Friendly;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Path;
  }

  [DllImport("user32.dll")] static extern int GetDisplayConfigBufferSizes(uint flags, out uint routes, out uint modes);
  [DllImport("user32.dll")] static extern int QueryDisplayConfig(uint flags, ref uint routeCount, [Out] Route[] routes, ref uint modeCount, [Out] Mode[] modes, IntPtr topology);
  [DllImport("user32.dll")] static extern int DisplayConfigGetDeviceInfo(ref Color info);
  [DllImport("user32.dll")] static extern int DisplayConfigGetDeviceInfo(ref Color2 info);
  [DllImport("user32.dll")] static extern int DisplayConfigGetDeviceInfo(ref Name info);
  [DllImport("user32.dll")] static extern int DisplayConfigSetDeviceInfo(ref Switch info);
  [DllImport("kernel32.dll")] static extern bool K32EnumProcesses([Out] uint[] ids, uint size, out uint used);
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Version { public int Size, Major, Minor, Build, Platform; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Pack; }
  [DllImport("ntdll.dll")] static extern int RtlGetVersion(ref Version version);

  // Windows 11 24H2 tells HDR and wide colour apart. Before that, one switch covers both.
  static readonly bool Separate = Build() >= 26100;

  /// Environment.OSVersion says Windows 8 to a program whose manifest does not name newer ones.
  static int Build() {
    var version = new Version { Size = Marshal.SizeOf(typeof(Version)) };
    return RtlGetVersion(ref version) == 0 ? version.Build : 0;
  }

  class Display { public Target Target; public bool Main; public string Hdr, Id, Name; public uint Width, Height; }

  static Header For(uint type, Type shape, Target target) {
    return new Header { Type = type, Size = (uint)Marshal.SizeOf(shape), Adapter = target.Adapter, Id = target.Id };
  }

  static void Check(int code, string what) { if (code != 0) throw new Exception(what + " " + code); }

  static string ReadHdr(Target target) {
    if (Separate) {
      var info = new Color2 { Header = For(15, typeof(Color2), target) };
      Check(DisplayConfigGetDeviceInfo(ref info), "color");
      if ((info.Bits & 16) == 0) return "unsupported";
      return info.ActiveMode == 2 ? "on" : (info.Bits & 32) != 0 ? "waiting" : "off";
    }
    var old = new Color { Header = For(9, typeof(Color), target) };
    Check(DisplayConfigGetDeviceInfo(ref old), "color");
    // Bit 2 means wide colour without HDR. Bit 3 means that Windows does not allow it now.
    if ((old.Bits & 1) == 0 || (old.Bits & 4) != 0 || (old.Bits & 8) != 0) return "unsupported";
    return (old.Bits & 2) != 0 ? "on" : "off";
  }

  static List<Display> Displays() {
    Route[] routes; Mode[] modes; uint routeCount, modeCount; int code, attempt = 0;
    do {
      Check(GetDisplayConfigBufferSizes(2, out routeCount, out modeCount), "sizes");
      routes = new Route[routeCount]; modes = new Mode[modeCount];
      code = QueryDisplayConfig(2, ref routeCount, routes, ref modeCount, modes, IntPtr.Zero);
    } while (code == 122 && ++attempt < 5);
    Check(code, "query");
    var found = new List<Display>();
    for (int i = 0; i < routeCount; i++) {
      if (routes[i].Source.Mode >= modeCount) continue;
      var mode = modes[routes[i].Source.Mode];
      var target = routes[i].Target;
      var name = new Name { Header = For(2, typeof(Name), target) };
      Check(DisplayConfigGetDeviceInfo(ref name), "name");
      found.Add(new Display { Target = target, Main = mode.X == 0 && mode.Y == 0, Hdr = ReadHdr(target), Id = name.Path, Name = name.Friendly, Width = mode.Width, Height = mode.Height });
    }
    return found;
  }

  static void SetHdr(string id, bool on) {
    var display = Displays().Find(delegate(Display one) { return one.Id == id; });
    if (display == null) throw new Exception("missing");
    if (display.Hdr == "unsupported") throw new Exception("unsupported");
    if ((display.Hdr == "off") != on) return;
    var change = new Switch { Header = For(Separate ? 16u : 10u, typeof(Switch), display.Target), On = on ? 1u : 0u };
    Check(DisplayConfigSetDeviceInfo(ref change), "set");
  }

  static void Processes(TextWriter output) {
    var ids = new uint[16384]; uint used;
    if (!K32EnumProcesses(ids, (uint)ids.Length * 4, out used)) throw new Exception("processes");
    int read = 0;
    for (int i = 0; i < used / 4; i++) {
      var file = Programs.File(ids[i]);
      if (file == "") continue;
      output.WriteLine(ids[i] + "\t" + file);
      read++;
    }
    if (read == 0) throw new Exception("processes");
  }

  public static int Run(TextWriter output) {
    var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
    string line;
    while ((line = input.ReadLine()) != null) {
      try {
        if (line == "displays") foreach (var one in Displays()) output.WriteLine(string.Join("\t", new string[] { one.Main ? "main" : "other", one.Hdr, one.Width + "x" + one.Height, one.Id, one.Name }));
        else if (line == "processes") Processes(output);
        else if (line.StartsWith("hdr on ")) SetHdr(line.Substring(7), true);
        else if (line.StartsWith("hdr off ")) SetHdr(line.Substring(8), false);
        else throw new Exception("command");
        output.WriteLine(".");
      } catch (Exception error) { output.WriteLine("!" + error.Message.Replace("\r", " ").Replace("\n", " ")); }
      output.Flush();
    }
    return 0;
  }
}
