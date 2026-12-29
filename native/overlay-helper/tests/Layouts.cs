// Writes each program's shared memory as its public description says, and checks what the helper reads from it.
using System;
using System.IO.MemoryMappedFiles;
using System.Text;

static class Layouts {
  static int failures;

  static void Check<T>(string what, Action<MemoryMappedViewAccessor> write, Func<MemoryMappedViewAccessor, T> read, T expected) {
    using (var file = MemoryMappedFile.CreateNew(null, 200000))
    using (var view = file.CreateViewAccessor()) {
      write(view);
      var got = read(view);
      if (Equals(got, expected)) return;
      Console.WriteLine(what + ": expected " + expected + ", got " + got);
      failures++;
    }
  }

  static void Text(MemoryMappedViewAccessor view, long at, string text) {
    var bytes = Encoding.Default.GetBytes(text);
    view.WriteArray(at, bytes, 0, bytes.Length);
  }

  static void Numbers(MemoryMappedViewAccessor view, params uint[] numbers) {
    for (int i = 0; i < numbers.Length; i++) view.Write(4 * i, numbers[i]);
  }

  static Action<MemoryMappedViewAccessor> Hwinfo(uint signature, int age, string sensor, params object[] readings) {
    return view => {
      Numbers(view, signature, 2, 1);
      view.Write(12, (long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalSeconds - age);
      uint[] sections = { 100, 264, 1, 1000, 316, (uint)readings.Length / 3 };
      for (int i = 0; i < 6; i++) view.Write(20 + 4 * i, sections[i]);
      Text(view, 108, sensor);
      for (int i = 0; i < readings.Length / 3; i++) {
        long at = 1000 + 316 * i;
        view.Write(at, 1u);
        Text(view, at + 12, (string)readings[3 * i]);
        view.Write(at + 284, (double)readings[3 * i + 1]);
        Text(view, at + 268, (string)readings[3 * i + 2]);
      }
    };
  }

  static Action<MemoryMappedViewAccessor> CoreTemp(bool fahrenheit, bool belowLimit, params float[] cores) {
    return view => {
      view.Write(1024, 100u);
      view.Write(1536, (uint)cores.Length);
      view.Write(1540, 1u);
      for (int i = 0; i < cores.Length; i++) view.Write(1544 + 4 * i, cores[i]);
      view.Write(2684, fahrenheit);
      view.Write(2685, belowLimit);
    };
  }

  /// Readings are: source, card, value.
  static Action<MemoryMappedViewAccessor> Afterburner(params object[] readings) {
    return view => {
      uint count = (uint)readings.Length / 3;
      Numbers(view, 0x4D41484D, 0x20000, 32, count, 1324, 0, 2, 1304);
      for (int i = 0; i < count; i++) {
        long at = 32 + 1324 * i;
        view.Write(at + 1320, (uint)readings[3 * i]);
        view.Write(at + 1316, (uint)readings[3 * i + 1]);
        view.Write(at + 1300, (float)readings[3 * i + 2]);
      }
      Text(view, 32 + 1324 * count, "VEN_1002&DEV_13C0&SUBSYS_1&REV_C9&BUS_14&DEV_0&FN_0");
      Text(view, 32 + 1324 * count + 1304, "VEN_1002&DEV_744C&SUBSYS_2&REV_C8&BUS_3&DEV_0&FN_0");
    };
  }

  static Action<MemoryMappedViewAccessor> Rivatuner(uint position, ulong start) {
    return view => {
      Numbers(view, 0x52545353, 0x20015, 12000, 100, 1);
      view.Write(100, 42u);
      Text(view, 104, "C:\\Games\\A, B.exe");
      view.Write(100 + 264, 0x10010006u);
      view.Write(100 + 268, 1u);
      for (uint i = 0; i < 4; i++) view.Write(100 + 924 + 4 * ((1022 + i) % 1024), 5000 + i);
      view.Write(100 + 5020, position);
      view.Write(100 + 9232 + 8, start);
      view.Write(100 + 9232 + 40, start + 17000);
      view.Write(100 + 9232 + 96, start + 13000);
      view.Write(100 + 9340, 4077u);
    };
  }

  static int Main() {
    const uint On = 0x53695748;
    Check("HWiNFO, the best name", Hwinfo(On, 1, "CPU [#0]: AMD: Enhanced", "Core Max", 80.0, "°C", "CPU (Tctl/Tdie)", 71.5, "°C"), Heat.Hwinfo, (double?)71.5);
    Check("HWiNFO in Fahrenheit", Hwinfo(On, 1, "CPU [#0]: Intel", "CPU Package", 212.0, "°F"), Heat.Hwinfo, (double?)100);
    Check("HWiNFO, not the processor", Hwinfo(On, 1, "GPU [#0]", "CPU Package", 50.0, "°C"), Heat.Hwinfo, null);
    Check("HWiNFO, stopped", Hwinfo(0x44414544, 1, "CPU [#0]", "CPU Package", 50.0, "°C"), Heat.Hwinfo, null);
    Check("HWiNFO, old", Hwinfo(On, 300, "CPU [#0]", "CPU Package", 50.0, "°C"), Heat.Hwinfo, null);
    Check("Core Temp", CoreTemp(false, false, 50, 61, 55), Heat.CoreTemp, (double?)61);
    Check("Core Temp, below the limit", CoreTemp(false, true, 50, 39, 45), Heat.CoreTemp, (double?)61);
    Check("Core Temp in Fahrenheit", CoreTemp(true, false, 212), Heat.CoreTemp, (double?)100);
    const uint All = uint.MaxValue;
    Check("Afterburner, processor", Afterburner(0x80u, 0u, 70f, 0x80u, All, 62f), global::Afterburner.Processor, (double?)62);
    Check("Afterburner, cores only", Afterburner(0x80u, 0u, 70f, 0x80u, 1u, 75f, 0x80u, 2u, 71f), global::Afterburner.Processor, (double?)75);
    Check("Afterburner, card", Afterburner(0x30u, 0u, 1f, 0x30u, 1u, 97f, 0u, 1u, 64f, 0x61u, 1u, float.MaxValue, 0x20u, 1u, 2500f),
      view => global::Afterburner.Gpu(view, "BUS_3&DEV_0&FN_0"), "gpu afterburner 97 64 - 2500 - -");
    Check("Afterburner, another card", Afterburner(0x30u, 0u, 1f), view => global::Afterburner.Gpu(view, "BUS_1&DEV_0&FN_0"), null);
    Check("RivaTuner, first look", Rivatuner(1022, 1000000), global::Rivatuner.Look, "");
    Check("RivaTuner, over the end of its list", Rivatuner(2, 2000000), global::Rivatuner.Look, "rt 42 5000 5001 5002 5003|A, B.exe\nreflex 42 0 2000000 2017000 2013000 4077\n");
    Check("RivaTuner, nothing new", Rivatuner(2, 2000000), global::Rivatuner.Look, "");
    Func<MemoryMappedViewAccessor, string> programs = view => string.Join(" ", global::Rivatuner.Programs(view).ConvertAll(app => app.Pid + " " + app.Flags.ToString("x") + " " + app.Path));
    Check("RivaTuner, its programs", Rivatuner(2, 2000000), programs, "42 10006 C:\\Games\\A, B.exe");
    Check("RivaTuner, an old version", view => { Rivatuner(2, 2000000)(view); view.Write(4, 0x20009u); }, programs, "42 0 C:\\Games\\A, B.exe");
    return failures;
  }
}
