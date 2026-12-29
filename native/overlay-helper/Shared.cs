// What other programs share in memory. All of it is only read, apart from RivaTuner's place for a line of text. Each is opened anew every time, so that it goes away with its program.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.IO.MemoryMappedFiles;
using System.Text;

static class Shared {
  /// Undefined memory gives the default: the program is closed, or its layout is another one.
  public static T Read<T>(string name, Func<MemoryMappedViewAccessor, T> read) {
    try {
      using (var file = MemoryMappedFile.OpenExisting(name, MemoryMappedFileRights.Read))
      using (var view = file.CreateViewAccessor(0, 0, MemoryMappedFileAccess.Read)) return read(view);
    } catch (Exception) {
      return default(T);
    }
  }

  /// False when it is closed or `change` says so.
  public static unsafe bool Change(string name, Func<IntPtr, bool> change) {
    try {
      using (var file = MemoryMappedFile.OpenExisting(name, MemoryMappedFileRights.ReadWrite))
      using (var view = file.CreateViewAccessor()) {
        byte* at = null;
        view.SafeMemoryMappedViewHandle.AcquirePointer(ref at);
        try { return change((IntPtr)at); } finally { view.SafeMemoryMappedViewHandle.ReleasePointer(); }
      }
    } catch (Exception) {
      return false;
    }
  }

  public static string Text(MemoryMappedViewAccessor view, long at, int length) {
    var bytes = new byte[length];
    view.ReadArray(at, bytes, 0, length);
    return Encoding.Default.GetString(bytes).Split('\0')[0];
  }

  public static string Number(double? value, string format) {
    return value.HasValue ? value.Value.ToString(format, CultureInfo.InvariantCulture) : "-";
  }

  public static string Gpu(string source, double? use, double? heat, double? power, double? clock, double? fan, double? memory) {
    if (use == null && heat == null && memory == null) return null;
    return "gpu " + source + " " + Number(use, "0.#") + " " + Number(heat, "0.#") + " " + Number(power, "0.#") + " " + Number(clock, "0") + " " + Number(fan, "0") + " " + Number(memory, "0");
  }
}

/// RivaTuner Statistics Server times every frame inside the game (RTSSSharedMemory.h in its SDK).
static class Rivatuner {
  public const string Name = "RTSSSharedMemoryV2";
  static readonly Dictionary<uint, uint> Positions = new Dictionary<uint, uint>();
  static readonly Dictionary<uint, ulong> Starts = new Dictionary<uint, ulong>();

  /// Whether it was open at the last look, and a number that changes with the programs that it is in and what they draw with.
  public static bool Open;
  public static ulong Stamp;

  public static void Frames(TextWriter output) {
    Stamp = 0;
    var text = Shared.Read(Name, Look);
    Open = text != null;
    if (text != null) output.Write(text);
  }

  public struct App { public uint Pid, Flags; public string Path; }

  public static List<App> Programs(MemoryMappedViewAccessor view) {
    var all = new List<App>();
    if (view.ReadUInt32(0) != 0x52545353) return all;
    long size = view.ReadUInt32(8), head = view.ReadUInt32(12), count = view.ReadUInt32(16);
    for (long at = head; at < head + count * size; at += size) {
      uint pid = view.ReadUInt32(at);
      if (pid != 0) all.Add(new App { Pid = pid, Flags = Flags(view, at), Path = Shared.Text(view, at + 4, 260) });
    }
    return all;
  }

  /// What it draws with (APPFLAG_ in the header), and 0x10000 for 64 bits. Before version 2.10 the numbers meant something else.
  static uint Flags(MemoryMappedViewAccessor view, long at) { return view.ReadUInt32(4) < 0x2000A ? 0 : view.ReadUInt32(at + 264) & 0x1FFFF; }

  public static string Look(MemoryMappedViewAccessor view) {
    uint version = view.ReadUInt32(4);
    // Version 2.5 brought the list of frame times.
    if (view.ReadUInt32(0) != 0x52545353 || version < 0x20005 || version >= 0x30000) return null;
    var text = new StringBuilder();
    long size = view.ReadUInt32(8), head = view.ReadUInt32(12), count = view.ReadUInt32(16);
    for (long i = 0; i < count; i++) {
      long at = head + i * size;
      uint pid = view.ReadUInt32(at);
      if (pid == 0) continue;
      Stamp = unchecked(Stamp * 31 + ((ulong)pid << 32 | Flags(view, at)));
      if (view.ReadUInt32(at + 268) == 0) continue;
      uint next = view.ReadUInt32(at + 5020) & 1023, from;
      bool known = Positions.TryGetValue(pid, out from);
      Positions[pid] = next;
      if (known && from != next) {
        text.Append("rt ").Append(pid);
        for (; from != next; from = (from + 1) & 1023) text.Append(' ').Append(view.ReadUInt32(at + 924 + 4 * from));
        var path = Shared.Text(view, at + 4, 260);
        text.Append('|').Append(path.Substring(path.LastIndexOf('\\') + 1)).Append('\n');
      }
      // Version 2.21 brought the times of NVIDIA Reflex.
      if (version >= 0x20015 && size >= 9344) Reflex(view, at + 9232, pid, text);
    }
    return text.ToString();
  }

  static void Reflex(MemoryMappedViewAccessor view, long at, uint pid, StringBuilder text) {
    ulong start = view.ReadUInt64(at + 8), last;
    bool known = Starts.TryGetValue(pid, out last);
    if (start == 0 || (known && last == start)) return;
    ulong input = view.ReadUInt64(at), present = view.ReadUInt64(at + 40), end = view.ReadUInt64(at + 96);
    uint frame = view.ReadUInt32(at + 108);
    // RivaTuner can write while this reads. Then the numbers are of two frames.
    if (view.ReadUInt64(at + 8) != start) return;
    Starts[pid] = start;
    // The first one can be left over from long ago.
    if (!known) return;
    text.Append("reflex ").Append(pid);
    foreach (var time in new[] { input, start, present, end, frame }) text.Append(' ').Append(time);
    text.Append('\n');
  }
}

/// MSI Afterburner (MAHMSharedMemory.h in its SDK).
static class Afterburner {
  const string Name = "MAHMSharedMemory";

  /// `Card` is the number of the core for the processor, and `Whole` for all of it.
  struct Reading { public uint Id, Card; public float Value; }
  const uint Whole = uint.MaxValue;

  static IEnumerable<Reading> Readings(MemoryMappedViewAccessor view) {
    if (view.ReadUInt32(0) != 0x4D41484D) yield break;
    long head = view.ReadUInt32(8), count = view.ReadUInt32(12), size = view.ReadUInt32(16);
    for (long i = 0; i < count; i++) {
      long at = head + i * size;
      float value = view.ReadSingle(at + 1300);
      if (!(value >= 0 && value < float.MaxValue)) continue;
      uint id = view.ReadUInt32(at + 1320);
      // The unit is text, for example °C.
      bool fahrenheit = (id == 0 || id == 0x80) && (view.ReadByte(at + 260) == 'F' || view.ReadByte(at + 261) == 'F');
      yield return new Reading { Id = id, Card = view.ReadUInt32(at + 1316), Value = fahrenheit ? (value - 32) / 1.8f : value };
    }
  }

  public static double? Processor(MemoryMappedViewAccessor view) {
    double? hottest = null;
    foreach (var one in Readings(view)) {
      if (one.Id != 0x80 || one.Value == 0) continue;
      if (one.Card == Whole) return one.Value;
      hottest = Math.Max(hottest ?? 0, one.Value);
    }
    return hottest;
  }

  public static double? Heat() { return Shared.Read(Name, Processor); }

  /// `address`: the end of the card's name there, for example `BUS_1&DEV_0&FN_0`.
  public static string Gpu(string address) {
    return address == null ? null : Shared.Read(Name, view => Gpu(view, address));
  }

  public static string Gpu(MemoryMappedViewAccessor view, string address) {
    if (view.ReadUInt32(4) < 0x20000) return null;
    long first = view.ReadUInt32(8) + (long)view.ReadUInt32(12) * view.ReadUInt32(16), count = view.ReadUInt32(24), size = view.ReadUInt32(28);
    for (uint i = 0; i < count; i++) {
      if (!Shared.Text(view, first + i * size, 260).EndsWith("&" + address, StringComparison.OrdinalIgnoreCase)) continue;
      var all = new Dictionary<uint, double?>();
      foreach (var one in Readings(view)) if (one.Card == i) all[one.Id] = one.Value;
      Func<uint, double?> of = id => { double? value; return all.TryGetValue(id, out value) ? value : null; };
      return Shared.Gpu("afterburner", of(0x30), of(0), of(0x61), of(0x20), of(0x10), of(0x31));
    }
    return null;
  }
}

/// The temperature of the processor. Windows gives none to normal programs, but these read it with their own driver and share it.
static class Heat {
  public static string Line() {
    return Line("afterburner", Afterburner.Heat()) ?? Line("hwinfo", Shared.Read<double?>("Global\\HWiNFO_SENS_SM2", Hwinfo)) ?? Line("coretemp", Shared.Read<double?>("CoreTempMappingObjectEx", CoreTemp) ?? Shared.Read<double?>("CoreTempMappingObject", CoreTemp)) ?? "heat -";
  }

  static string Line(string source, double? heat) {
    return heat > 0 && heat < 150 ? "heat " + source + " " + Shared.Number(heat, "0.0") : null;
  }

  /// The best first. These names are English in every language of HWiNFO.
  static readonly string[] Names = { "CPU Package", "CPU (Tctl/Tdie)", "CPU Die (average)", "CPU (Tctl)", "CPU (Tdie)", "Core Max" };

  public static double? Hwinfo(MemoryMappedViewAccessor view) {
    // `HWiS`. It says something else once sharing has stopped, as it does after 12 hours in the free version.
    if (view.ReadUInt32(0) != 0x53695748) return null;
    long age = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalSeconds - view.ReadInt64(12);
    if (age > 60) return null;
    long sensors = view.ReadUInt32(20), sensorSize = view.ReadUInt32(24), values = view.ReadUInt32(32), size = view.ReadUInt32(36), count = view.ReadUInt32(40);
    int best = Names.Length;
    double? heat = null;
    for (long i = 0; i < count; i++) {
      long at = values + i * size;
      if (view.ReadUInt32(at) != 1) continue;
      int rank = Array.IndexOf(Names, Shared.Text(view, at + 12, 128));
      if (rank < 0 || rank >= best || !Shared.Text(view, sensors + view.ReadUInt32(at + 4) * sensorSize + 8, 128).StartsWith("CPU [#", StringComparison.Ordinal)) continue;
      double value = view.ReadDouble(at + 284);
      best = rank;
      heat = Shared.Text(view, at + 268, 16).Contains("F") ? (value - 32) / 1.8 : value;
    }
    return heat;
  }

  public static double? CoreTemp(MemoryMappedViewAccessor view) {
    long cores = view.ReadUInt32(1536), processors = view.ReadUInt32(1540);
    bool fahrenheit = view.ReadByte(2684) != 0, belowLimit = view.ReadByte(2685) != 0;
    double? hottest = null;
    for (long i = 0; i < Math.Min(256, cores * processors); i++) {
      double heat = view.ReadSingle(1544 + 4 * i);
      if (belowLimit) heat = view.ReadUInt32(1024 + 4 * (i / cores)) - heat;
      if (fahrenheit) heat = (heat - 32) / 1.8;
      if (!(heat <= hottest)) hottest = heat;
    }
    return hottest;
  }
}
