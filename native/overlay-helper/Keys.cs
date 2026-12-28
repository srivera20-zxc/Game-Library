// A game can switch off the shortcuts of all other programs. So while a window fills its display, this asks Windows whether the keys of our own shortcuts are down.
// It asks about those keys and Ctrl, Alt, Shift and Windows, and no others. It changes and holds back nothing.
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

static class Keys {
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);

  class Wanted { public uint Id, Modifiers; public int Key; public bool Down; }
  static volatile List<Wanted> all = new List<Wanted>();

  /// `<id>:<modifiers>:<key> ...`, or nothing.
  public static void Hear(string text) {
    var next = new List<Wanted>();
    foreach (var one in text.Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries)) {
      var parts = one.Split(':');
      uint id, modifiers, key;
      if (parts.Length == 3 && uint.TryParse(parts[0], out id) && uint.TryParse(parts[1], out modifiers) && uint.TryParse(parts[2], out key) && key < 256)
        // Down until seen up, so keys that are already held do not count.
        next.Add(new Wanted { Id = id, Modifiers = modifiers, Key = (int)key, Down = true });
    }
    all = next;
  }

  static bool Down(int key) { return GetAsyncKeyState(key) < 0; }

  static uint Modifiers() {
    return (Down(0x12) ? 1u : 0) | (Down(0x11) ? 2u : 0) | (Down(0x10) ? 4u : 0) | (Down(0x5B) || Down(0x5C) ? 8u : 0);
  }

  public static int Watch(TextWriter output) {
    int look = 0;
    bool full = false;
    try {
      while (true) {
        if (look-- <= 0) {
          uint pid;
          bool now = Front.Look(out pid).Contains(" 1 ");
          if (now && !full) foreach (var one in all) one.Down = true;
          full = now;
          look = full ? 25 : 0;
          // Also notices when nobody listens any more.
          output.WriteLine("watching " + (full ? 1 : 0));
          output.Flush();
        }
        if (full) {
          foreach (var one in all) {
            bool down = Down(one.Key);
            if (down && !one.Down && Modifiers() == one.Modifiers) { output.WriteLine("key " + one.Id); output.Flush(); }
            one.Down = down;
          }
        }
        Thread.Sleep(full ? 20 : 500);
      }
    } catch (IOException) {
      return 0;
    }
  }
}
