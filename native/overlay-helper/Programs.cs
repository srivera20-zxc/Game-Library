// What Windows' own list says about a program: when it started, and its file. Asking the list opens no program, which a game's anti-cheat could mind.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;

static class Programs {
  [StructLayout(LayoutKind.Sequential)] struct Text { public ushort Length, Room; public IntPtr Buffer; }
  [StructLayout(LayoutKind.Sequential)] struct ImageOf { public IntPtr Id; public Text Name; }
  [DllImport("ntdll.dll")] static extern uint NtQuerySystemInformation(int kind, IntPtr buffer, int size, out int needed);
  [DllImport("ntdll.dll")] static extern uint NtQuerySystemInformation(int kind, ref ImageOf image, int size, IntPtr needed);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern uint QueryDosDeviceW(string drive, StringBuilder target, int size);
  const uint TooSmall = 0xC0000004;

  public static string Line(uint pid) {
    var started = Started(pid);
    return "program " + pid + " " + (started.HasValue ? started.Value.ToString(CultureInfo.InvariantCulture) : "-") + "|" + File(pid);
  }

  /// In milliseconds since 1970.
  static long? Started(uint pid) {
    One one;
    return All().TryGetValue(pid, out one) && one.Started > 0 ? (long?)one.Started : null;
  }

  /// `Started` in milliseconds since 1970, 0 when Windows does not say. `Parent`: the program that started it, which can have ended.
  public struct One { public uint Pid, Parent; public long Started; }

  /// Empty when Windows does not answer.
  public static Dictionary<uint, One> All() {
    var all = new Dictionary<uint, One>();
    int size = 1 << 20;
    for (int i = 0; i < 6; i++) {
      var buffer = Marshal.AllocHGlobal(size);
      try {
        int needed;
        uint status = NtQuerySystemInformation(5, buffer, size, out needed);
        // The list can grow until the next try.
        if (status == TooSmall) { size = Math.Max(needed, size) + (1 << 18); continue; }
        if (status != 0) return all;
        // SYSTEM_PROCESS_INFORMATION for 64 bits.
        for (var at = buffer; ; ) {
          uint pid = (uint)Marshal.ReadInt64(at, 80);
          long time = Marshal.ReadInt64(at, 32);
          all[pid] = new One { Pid = pid, Parent = (uint)Marshal.ReadInt64(at, 88), Started = time > 0 ? (long)(DateTime.FromFileTimeUtc(time) - new DateTime(1970, 1, 1)).TotalMilliseconds : 0 };
          int next = Marshal.ReadInt32(at);
          if (next == 0) return all;
          at = IntPtr.Add(at, next);
        }
      } finally { Marshal.FreeHGlobal(buffer); }
    }
    return all;
  }

  public static string File(uint pid) { return WithDrive(Image(pid)); }

  /// As Windows knows it, without a drive letter. Empty when it does not tell.
  public static string Image(uint pid) {
    const int Room = 65534;
    var buffer = Marshal.AllocHGlobal(Room);
    try {
      var image = new ImageOf { Id = new IntPtr((long)pid), Name = new Text { Room = Room, Buffer = buffer } };
      if (NtQuerySystemInformation(88, ref image, Marshal.SizeOf(typeof(ImageOf)), IntPtr.Zero) != 0 || image.Name.Length == 0) return ""; // Parts of Windows itself have no name.
      return Marshal.PtrToStringUni(image.Name.Buffer, image.Name.Length / 2);
    } finally { Marshal.FreeHGlobal(buffer); }
  }

  /// Windows answers with `\Device\HarddiskVolume3\...`. A path without a drive letter stays as it is.
  static string WithDrive(string path) {
    var target = new StringBuilder(1024);
    for (char letter = 'A'; letter <= 'Z'; letter++) {
      if (QueryDosDeviceW(letter + ":", target, target.Capacity) == 0) continue;
      var device = target + "\\";
      if (path.StartsWith(device, StringComparison.OrdinalIgnoreCase)) return letter + ":\\" + path.Substring(device.Length);
    }
    return path;
  }
}
