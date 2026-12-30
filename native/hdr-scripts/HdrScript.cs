// "HDR on.exe" and "HDR off.exe", for launchers that can run a program before and after a game.
// Off only turns off what On turned on. A note beside the programs remembers which display that was.
// Both always end with 0, because a launcher may refuse to start a game when its script fails.
// `--try` writes down what would happen and changes nothing.
using System;
using System.IO;

static partial class Hdr {
  static int Main(string[] args) {
    bool only = args.Length > 0 && args[0] == "--try";
    string said;
    try {
      string folder = AppDomain.CurrentDomain.BaseDirectory;
      string note = Path.Combine(folder, "turned-on.txt");
#if ON
      said = On(note, only);
#else
      said = Off(note, only);
#endif
    } catch (Exception error) { said = "failed: " + error.Message; }
    if (only) Console.Out.WriteLine(said);
    return 0;
  }

#if ON
  static string On(string note, bool only) {
    var main = Displays().Find(delegate(Display one) { return one.Main; });
    if (main == null) return "no main display";
    if (main.Hdr != "off") return "nothing to do: " + main.Hdr;
    if (only) return "would turn on";
    File.WriteAllText(note, main.Id);
    try { SetHdr(main.Id, true); } catch { File.Delete(note); throw; }
    return "turned on";
  }
#else
  static string Off(string note, bool only) {
    if (!File.Exists(note)) return "nothing to do: HDR was not turned on by HDR on";
    if (only) return "would turn off";
    SetHdr(File.ReadAllText(note), false);
    File.Delete(note);
    return "turned off";
  }
#endif
}
