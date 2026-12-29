// Which programs RivaTuner is in, and what they draw with. It is already read for the frame times, so this costs a comparison.
using System.Collections.Generic;
using System.Text;

static class Apps {
  static string told;
  static ulong seen;
  static uint seenFull;

  /// The list when it changed, or null. `full`: the last program that filled its display, which RivaTuner may not be in. `look`: also find out which programs have ended.
  public static string News(uint full, bool look) {
    if (!look && told != null && Rivatuner.Stamp == seen && full == seenFull) return null;
    seen = Rivatuner.Stamp;
    seenFull = full;
    var line = new StringBuilder("apps ").Append(Rivatuner.Open ? 1 : 0);
    // Not known while it is closed.
    foreach (var app in Shared.Read(Rivatuner.Name, Rivatuner.Programs) ?? new List<Rivatuner.App>()) {
      if (app.Pid == full) full = 0;
      // RivaTuner can keep a program that has ended.
      if (Programs.Image(app.Pid) != "") line.Append('|').Append(app.Pid).Append(' ').Append(app.Flags.ToString("x")).Append(' ').Append(app.Path);
    }
    var file = full == 0 ? "" : Programs.File(full);
    if (file != "") line.Append('|').Append(full).Append(" - ").Append(file);
    var next = line.ToString();
    return next == told ? null : told = next;
  }
}
