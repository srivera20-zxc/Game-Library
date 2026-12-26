/**
 * A fixed Windows PowerShell 5.1 script: Node cannot call the DisplayConfig functions itself.
 * It answers one line of input at a time and ends when its input closes, so it cannot outlive the app.
 * Struct layouts and bits follow wingdi.h in the Windows SDK.
 *
 * Commands: `displays`, `processes`, `hdr on <display id>`, `hdr off <display id>`.
 * Every answer ends with a line that is `.` or, on failure, `!` and a reason.
 */
export const HELPER_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

public static class HdrHelper {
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
  [StructLayout(LayoutKind.Sequential)] struct ImageName { public IntPtr ProcessId; public ushort Length, MaximumLength; public IntPtr Buffer; }

  [DllImport("user32.dll")] static extern int GetDisplayConfigBufferSizes(uint flags, out uint routes, out uint modes);
  [DllImport("user32.dll")] static extern int QueryDisplayConfig(uint flags, ref uint routeCount, [Out] Route[] routes, ref uint modeCount, [Out] Mode[] modes, IntPtr topology);
  [DllImport("user32.dll")] static extern int DisplayConfigGetDeviceInfo(ref Color info);
  [DllImport("user32.dll")] static extern int DisplayConfigGetDeviceInfo(ref Color2 info);
  [DllImport("user32.dll")] static extern int DisplayConfigGetDeviceInfo(ref Name info);
  [DllImport("user32.dll")] static extern int DisplayConfigSetDeviceInfo(ref Switch info);
  [DllImport("kernel32.dll")] static extern bool K32EnumProcesses([Out] uint[] ids, uint size, out uint used);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern uint QueryDosDevice(string drive, StringBuilder device, uint size);
  [DllImport("ntdll.dll")] static extern int NtQuerySystemInformation(int kind, ref ImageName info, int size, IntPtr used);

  // Windows 11 24H2 tells HDR and wide colour apart. Before that, one switch covers both.
  static readonly bool Separate = Environment.OSVersion.Version.Build >= 26100;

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

  // Asks Windows for each path by number. No process is opened, which anti-cheat software could object to.
  static void Processes(TextWriter output) {
    var drives = new Dictionary<string, string>();
    var device = new StringBuilder(1024);
    for (char letter = 'A'; letter <= 'Z'; letter++) if (QueryDosDevice(letter + ":", device, 1024) != 0) drives[device.ToString() + "\\"] = letter + ":\\";
    var ids = new uint[16384]; uint used;
    if (!K32EnumProcesses(ids, (uint)ids.Length * 4, out used)) throw new Exception("processes");
    IntPtr buffer = Marshal.AllocHGlobal(65534);
    try {
      int read = 0;
      for (int i = 0; i < used / 4; i++) {
        var info = new ImageName { ProcessId = (IntPtr)(long)ids[i], MaximumLength = 65534, Buffer = buffer };
        if (NtQuerySystemInformation(88, ref info, Marshal.SizeOf(typeof(ImageName)), IntPtr.Zero) != 0 || info.Length == 0) continue;
        string path = Marshal.PtrToStringUni(buffer, info.Length / 2);
        foreach (var drive in drives) if (path.StartsWith(drive.Key, StringComparison.OrdinalIgnoreCase)) { path = drive.Value + path.Substring(drive.Key.Length); break; }
        output.WriteLine(ids[i] + "\t" + path);
        read++;
      }
      if (read == 0) throw new Exception("processes");
    } finally { Marshal.FreeHGlobal(buffer); }
  }

  public static void Run() {
    var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
    var output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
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
  }
}
'@
[HdrHelper]::Run()
`
