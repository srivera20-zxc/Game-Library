// Graphics cards as Windows itself knows them, from the functions that Task Manager uses (d3dkmthk.h in the Windows Driver Kit).
// Unlike the performance counters, they have no translated names and cost next to nothing.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;

class Cards {
  [DllImport("gdi32.dll")] static extern int D3DKMTEnumAdapters2(ref Enumeration all);
  [DllImport("gdi32.dll")] static extern int D3DKMTQueryAdapterInfo(ref Question question);
  [DllImport("gdi32.dll")] static extern int D3DKMTQueryStatistics(IntPtr statistics);
  [DllImport("gdi32.dll")] static extern int D3DKMTCloseAdapter(ref uint adapter);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);

  [StructLayout(LayoutKind.Sequential)] struct Enumeration { public uint Count; public IntPtr Adapters; }
  [StructLayout(LayoutKind.Sequential)] struct Question { public uint Adapter, Type; public IntPtr Answer; public uint Size; }

  // D3DKMT_QUERYSTATISTICS: what to ask, the card, the process, the answer, and which node or segment.
  const int StatisticsSize = 808, Answer = 24, Part = 800;
  const int OfAdapter = 0, OfSegment = 3, OfNode = 5, OfProcessNode = 6;
  // KMTQUERYADAPTERINFOTYPE.
  const uint AddressOf = 6, TypeOf = 15, IdsOf = 31, NodePerformanceOf = 61, PerformanceOf = 62;
  const int LookAgainMs = 30000;

  class Card {
    public uint Handle;
    public long Luid;
    public uint Vendor, Bus, Device, Function, Nodes, Segments;
    public double Memory;
    public long[] Ran;
    public long RanAt;
  }

  readonly IntPtr statistics = Marshal.AllocHGlobal(StatisticsSize);
  readonly IntPtr buffer = Marshal.AllocHGlobal(1024);
  List<Card> cards = new List<Card>();
  readonly Stopwatch looked = new Stopwatch();
  Card chosen;

  /// As in MSI Afterburner's names.
  public string Address { get { return chosen == null ? null : "BUS_" + chosen.Bus + "&DEV_" + chosen.Device + "&FN_" + chosen.Function; } }

  /// The card that has worked most for this program. Without one, the card with the most memory of its own.
  public string Choose(uint pid) {
    // Also finds a card that came later, and one whose driver was replaced.
    if (cards.Count == 0 || looked.ElapsedMilliseconds > LookAgainMs) Find();
    Card best = null;
    if (pid != 0 && cards.Count > 1) {
      var process = OpenProcess(0x1000, false, pid);
      if (process != IntPtr.Zero) {
        long most = 0;
        foreach (var card in cards) {
          long ran = 0;
          for (uint node = 0; node < card.Nodes; node++) if (Ask(card, OfProcessNode, process, node)) ran += Marshal.ReadInt64(statistics, Answer);
          if (ran > most) { most = ran; best = card; }
        }
        CloseHandle(process);
      }
    }
    if (best == null) foreach (var card in cards) if (best == null || card.Memory > best.Memory) best = card;
    chosen = best;
    return best == null ? null : "card " + best.Vendor.ToString("x4") + " " + best.Bus + " " + best.Device + " " + best.Function;
  }

  public string Read() {
    var card = chosen;
    if (card == null) return null;
    double? use = Use(card), heat = null, clock = null;
    // Temperature in tenths of a degree. 0: the driver does not say.
    if (Ask(card, PerformanceOf, 64, 0) && Marshal.ReadInt32(buffer, 56) > 0) heat = Marshal.ReadInt32(buffer, 56) / 10.0;
    // The first node is the one that draws.
    if (Ask(card, NodePerformanceOf, 56, 0) && Marshal.ReadInt64(buffer, 8) > 0) clock = Marshal.ReadInt64(buffer, 8) / 1e6;
    return Shared.Gpu("windows", use, heat, null, clock, null, Memory(card));
  }

  /// Like Task Manager: the busiest part of the card since the last look.
  double? Use(Card card) {
    var ran = new long[card.Nodes];
    long now = Stopwatch.GetTimestamp();
    for (uint node = 0; node < card.Nodes; node++) {
      if (!Ask(card, OfNode, IntPtr.Zero, node)) return null;
      ran[node] = Marshal.ReadInt64(statistics, Answer);
    }
    double? use = null;
    if (card.Ran != null) {
      double passed = (now - card.RanAt) * 1e7 / Stopwatch.Frequency;
      use = 0;
      for (int node = 0; node < ran.Length; node++) use = Math.Max(use.Value, Math.Min(100, 100 * (ran[node] - card.Ran[node]) / passed));
    }
    card.Ran = ran;
    card.RanAt = now;
    return use;
  }

  double? Memory(Card card) {
    double own = 0, borrowed = 0;
    for (uint segment = 0; segment < card.Segments; segment++) {
      if (!Ask(card, OfSegment, IntPtr.Zero, segment)) continue;
      double used = Marshal.ReadInt64(statistics, Answer + 16) / 1048576.0;
      if (Marshal.ReadInt32(statistics, Answer + 40) != 0) borrowed += used;
      else own += used;
    }
    // A card in the processor has next to no memory of its own, and draws in that of the PC.
    double all = card.Memory < 2048 ? own + borrowed : own;
    return all > 0 ? all : (double?)null;
  }

  void Find() {
    looked.Restart();
    foreach (var card in cards) { var handle = card.Handle; D3DKMTCloseAdapter(ref handle); }
    var before = cards;
    cards = new List<Card>();
    var all = new Enumeration();
    if (D3DKMTEnumAdapters2(ref all) < 0 || all.Count == 0) return;
    const int size = 20;
    all.Adapters = Marshal.AllocHGlobal((int)all.Count * size);
    if (D3DKMTEnumAdapters2(ref all) >= 0) {
      for (int i = 0; i < all.Count; i++) {
        var card = new Card { Handle = (uint)Marshal.ReadInt32(all.Adapters, i * size), Luid = Marshal.ReadInt64(all.Adapters, i * size + 4) };
        if (Describe(card)) {
          // Another look must not lose the last count.
          var same = before.Find(one => one.Luid == card.Luid && one.Nodes == card.Nodes);
          if (same != null) { card.Ran = same.Ran; card.RanAt = same.RanAt; }
          cards.Add(card);
        } else D3DKMTCloseAdapter(ref card.Handle);
      }
    }
    Marshal.FreeHGlobal(all.Adapters);
  }

  bool Describe(Card card) {
    // Draws, and is neither software nor a display over the network.
    if (!Ask(card, TypeOf, 4, 0)) return false;
    int type = Marshal.ReadInt32(buffer);
    if ((type & 1) == 0 || (type & 4) != 0 || (type & 64) != 0) return false;
    if (!Ask(card, AddressOf, 12, 0)) return false;
    card.Bus = (uint)Marshal.ReadInt32(buffer);
    card.Device = (uint)Marshal.ReadInt32(buffer, 4);
    card.Function = (uint)Marshal.ReadInt32(buffer, 8);
    if (Ask(card, IdsOf, 28, 0)) card.Vendor = (uint)Marshal.ReadInt32(buffer, 4);
    if (!Ask(card, OfAdapter, IntPtr.Zero, 0)) return false;
    card.Segments = (uint)Marshal.ReadInt32(statistics, Answer);
    card.Nodes = (uint)Marshal.ReadInt32(statistics, Answer + 4);
    for (uint segment = 0; segment < card.Segments; segment++)
      if (Ask(card, OfSegment, IntPtr.Zero, segment) && Marshal.ReadInt32(statistics, Answer + 40) == 0) card.Memory += Marshal.ReadInt64(statistics, Answer) / 1048576.0;
    return true;
  }

  bool Ask(Card card, uint type, int size, int first) {
    for (int i = 0; i < size; i += 4) Marshal.WriteInt32(buffer, i, 0);
    Marshal.WriteInt32(buffer, first);
    var question = new Question { Adapter = card.Handle, Type = type, Answer = buffer, Size = (uint)size };
    return D3DKMTQueryAdapterInfo(ref question) >= 0;
  }

  bool Ask(Card card, int type, IntPtr process, uint part) {
    for (int i = 0; i < StatisticsSize; i += 4) Marshal.WriteInt32(statistics, i, 0);
    Marshal.WriteInt32(statistics, 0, type);
    Marshal.WriteInt64(statistics, 4, card.Luid);
    Marshal.WriteIntPtr(statistics, 16, process);
    Marshal.WriteInt32(statistics, Part, (int)part);
    return D3DKMTQueryStatistics(statistics) >= 0;
  }
}
