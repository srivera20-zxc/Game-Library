// Lets RivaTuner Statistics Server draw our line inside the game, as its SDK describes. A window of our own above a game makes Windows put every frame together, which costs frames.
// RivaTuner shows the text in every game that it is in. Its on-screen display can be off as a whole. Then this turns it on for as long as there is a line, and off again after.
using System;
using System.IO;
using System.IO.MemoryMappedFiles;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

static unsafe class Osd {
  const string Owner = "GameLibrary";
  const uint Visible = 1;
  const int Header = 36, OwnerAt = 256, TextAt = 512, Most = 4095;
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr LoadLibraryW(string file);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern uint GetPrivateProfileIntW(string part, string name, int usual, string file);
  [DllImport("kernel32.dll")] static extern bool FreeLibrary(IntPtr library);
  [DllImport("kernel32.dll", CharSet = CharSet.Ansi)] static extern IntPtr GetProcAddress(IntPtr library, string name);
  [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate uint GetFlags();
  [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate uint SetFlags(uint and, uint xor);

  static readonly object One = new object();
  static string line;
  /// The RivaTuner that the display was looked at in. The user can still turn it off there, and then it stays off.
  static int looked;
  static bool turnedOn;
  static string told, news;
  /// RivaTuner's settings, and how high its letters are, in pixels.
  static string settings;
  static DateTime settingsAt;
  static double letters = 14;

  /// `code`: the text in base64, or `-` for none.
  public static void Draw(string code) {
    string text = null;
    try { if (code != "-") text = Encoding.UTF8.GetString(Convert.FromBase64String(code)); } catch (FormatException) { }
    lock (One) {
      bool first = line == null;
      if (text == null) { Clear(); return; }
      line = text;
      Tell((!first || Look()) && Shared.Change("RTSSSharedMemoryV2", at => Put(at, Sized(line))));
    }
  }

  /// RivaTuner can be opened or restarted while there is a line. Call now and then.
  public static void Again() {
    lock (One) if (line != null) Tell(Look() && Shared.Change("RTSSSharedMemoryV2", at => Put(at, Sized(line))));
  }

  public static void End() { lock (One) Clear(); }

  /// What the app does not know yet, or null.
  public static string News() { lock (One) { var one = news; news = null; return one; } }

  static void Tell(bool good) {
    var next = good ? "drawn 1" : "drawn 0";
    if (next != told) news = told = next;
  }

  static void Clear() {
    if (line == null) return;
    line = told = null;
    Shared.Change("RTSSSharedMemoryV2", at => Put(at, null));
    if (turnedOn) Switch(false);
    turnedOn = false;
    looked = 0;
  }

  /// Layout: RTSSSharedMemory.h. The first place is for Afterburner.
  static bool Put(IntPtr start, string text) {
    byte* at = (byte*)start;
    uint* head = (uint*)at;
    // Version 2.14 brought the lock.
    if (head[0] != 0x52545353 || head[1] < 0x2000E || head[1] >= 0x30000) return false;
    byte* mine = null, free = null;
    for (uint i = 1; i < head[7]; i++) {
      byte* place = at + head[6] + (long)i * head[5];
      var owner = new string((sbyte*)(place + OwnerAt));
      if (owner == Owner) { mine = place; break; }
      if (owner == "" && free == null) free = place;
    }
    if (mine == null) {
      if (text == null) return true;
      if (free == null) return false;
      Write(mine = free, OwnerAt, Owner);
    }
    int tries = 0;
    while ((Interlocked.CompareExchange(ref *(int*)(at + Header), 1, 0) & 1) != 0) {
      if (++tries > 50) return false;
      Thread.Sleep(1);
    }
    try {
      Write(mine, TextAt, text ?? "");
      if (text == null) Write(mine, OwnerAt, "");
    } finally { *(int*)(at + Header) = 0; }
    head[8]++;
    return true;
  }

  static void Write(byte* place, int offset, string text) {
    // RivaTuner knows one byte for each letter.
    var bytes = Encoding.GetEncoding(1252).GetBytes(text);
    int length = Math.Min(bytes.Length, offset == TextAt ? Most : 255);
    for (int i = 0; i < length; i++) place[offset + i] = bytes[i];
    place[offset + length] = 0;
  }

  /// The app gives sizes in pixels, and RivaTuner wants a percentage of its own font.
  static string Sized(string text) {
    return Regex.Replace(text, @"<S=(-?)(\d+)px>", size => "<S=" + size.Groups[1].Value + Math.Max(1, Math.Round(int.Parse(size.Groups[2].Value) * 100 / letters)) + ">");
  }

  /// The user can choose another font at any time.
  static void Measure() {
    try {
      var at = File.GetLastWriteTimeUtc(settings);
      if (at == settingsAt) return;
      settingsAt = at;
      double height = Number("Font", "Height", -7), zoom = Number("OSD", "ZoomRatio", 2);
      letters = Math.Max(4, Math.Abs(height) * Math.Max(1, zoom));
    } catch (IOException) { } catch (UnauthorizedAccessException) { }
  }

  static int Number(string part, string name, int usual) { return unchecked((int)GetPrivateProfileIntW(part, name, usual, settings)); }

  static bool Look() {
    if (settings != null) Measure();
    int id = 0;
    foreach (var program in System.Diagnostics.Process.GetProcessesByName("RTSS")) using (program) id = program.Id;
    if (id == 0) return false;
    if (id == looked) return true;
    var before = Switch(true);
    if (before == null) return false;
    turnedOn = before == false;
    looked = id;
    Measure();
    return true;
  }

  /// The switch is in RivaTuner's own library, next to its program. Returns how it was, or null when it cannot be reached.
  static bool? Switch(bool on) {
    var file = "";
    foreach (var program in System.Diagnostics.Process.GetProcessesByName("RTSS")) using (program) file = Programs.File((uint)program.Id);
    if (file == "") return null;
    settings = Path.Combine(Path.GetDirectoryName(file), @"Profiles\Global");
    // Not kept open, or RivaTuner could not be updated meanwhile.
    var library = LoadLibraryW(Path.Combine(Path.GetDirectoryName(file), "RTSSHooks64.dll"));
    if (library == IntPtr.Zero) return null;
    try {
      IntPtr get = GetProcAddress(library, "GetFlags"), set = GetProcAddress(library, "SetFlags");
      if (get == IntPtr.Zero || set == IntPtr.Zero) return null;
      bool was = (((GetFlags)Marshal.GetDelegateForFunctionPointer(get, typeof(GetFlags)))() & Visible) != 0;
      if (was != on) ((SetFlags)Marshal.GetDelegateForFunctionPointer(set, typeof(SetFlags)))(~Visible, on ? Visible : 0);
      return was;
    } finally { FreeLibrary(library); }
  }
}
