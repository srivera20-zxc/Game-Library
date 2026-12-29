// RivaTuner's settings for one game: `Profiles\<game.exe>.cfg` in its folder. Some DirectX 11 games also answer to DirectX 10. RivaTuner then draws where
// nobody can see it. This turns its part for DirectX 10 off for that game, as its own templates do for some games, and can take that back.
//
// That folder is only for administrators. Nothing here runs as one: Windows copies the finished file itself, after its own question. See Shell.cs
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;

static class Profile {
  const string Section = "RendererDirect3D10", Key = "Enable", Off = "0";
  const int Most = 1 << 20;

  /// `--profile folder`, `--profile fix <game.exe> <window>` or `--profile undo <game.exe> <window> <what was there>`. Says `profile <answer>`, and after `done` what was there.
  public static int Run(string[] args, TextWriter output) {
    output.WriteLine("profile " + Answer(args));
    output.Flush();
    return 0;
  }

  static string Answer(string[] args) {
    try {
      var folder = Folder();
      if (folder == null) return "closed";
      if (args.Length == 2 && args[1] == "folder") return "folder " + folder;
      ulong window;
      if (args.Length < 4 || !ulong.TryParse(args[3], out window)) return "odd";
      if (args[1] == "fix" && args.Length == 4) return Change(folder, args[2], null, window);
      if (args[1] == "undo" && args.Length == 5) return Change(folder, args[2], args[4], window);
      return "odd";
    } catch (IOException) {
      return "failed";
    } catch (UnauthorizedAccessException) {
      return "failed";
    }
  }

  /// Of the RivaTuner that is open.
  static string Folder() {
    foreach (var program in System.Diagnostics.Process.GetProcessesByName("RTSS")) using (program) {
      var file = Programs.File((uint)program.Id);
      var folder = file == "" ? null : Path.Combine(Path.GetDirectoryName(file), "Profiles");
      if (folder != null && Directory.Exists(folder)) return folder;
    }
    return null;
  }

  /// Where the profile of this game goes, or null when the name is not a plain one.
  public static string Place(string folder, string name) {
    // The same as isProgram in src/shared/overlay.ts. Windows takes `con.exe.cfg` for a device.
    if (!Regex.IsMatch(name, @"\A[\p{L}\p{N}_][\p{L}\p{N} _.,'&!+()\[\]#@~-]{0,120}\.exe\z", RegexOptions.IgnoreCase) || Regex.IsMatch(name, @"\A(con|prn|aux|nul|com\d|lpt\d)\.", RegexOptions.IgnoreCase)) return null;
    var place = Path.GetFullPath(Path.Combine(folder, name + ".cfg"));
    return string.Equals(Path.GetDirectoryName(place), Path.GetFullPath(folder).TrimEnd('\\'), StringComparison.OrdinalIgnoreCase) ? place : null;
  }

  /// `was`: null to turn it off, and to undo that, what was there before. What is in the folder at the end decides, not what Windows says.
  public static string Change(string folder, string name, string was, ulong window) {
    var place = Place(folder, name);
    if (place == null || (File.Exists(place) && (File.GetAttributes(place) & FileAttributes.ReparsePoint) != 0)) return "odd";
    var before = Read(place);
    if (before != null && before.Length > Most) return "odd";
    var had = was;
    byte[] after;
    var reason = was == null ? Fix(before, out after, out had) : Undo(before, was, out after);
    if (reason != null) return reason;
    bool refused = after == null ? Shell.Delete(place, window) : Shell.Write(folder, Path.GetFileName(place), after, before != null, window);
    if (Same(Read(place), after)) return was == null ? "done " + had : "done";
    return refused ? "refused" : "failed";
  }

  static byte[] Read(string place) { return File.Exists(place) ? File.ReadAllBytes(place) : null; }

  static bool Same(byte[] a, byte[] b) { return a == null || b == null ? a == b : a.SequenceEqual(b); }

  /// Gives a reason to change nothing, or null. `was`: `new` for no file, `none` for no such part in it, `section` for a part without the key, or `value:` and the value.
  public static string Fix(byte[] before, out byte[] after, out string was) {
    after = null;
    was = null;
    bool wide;
    var lines = Lines(before, out wide);
    if (lines == null) return "odd";
    int head, key;
    Find(lines, out head, out key);
    var end = lines.Select(Ending).FirstOrDefault(one => one != "") ?? "\r\n";
    if (key >= 0) {
      var value = Value(lines[key]);
      if (value == Off) return "same";
      was = "value:" + value;
      if (!IsWas(was)) return "odd";
      lines[key] = With(lines[key], Off);
    } else {
      was = head >= 0 ? "section" : before == null ? "new" : "none";
      int at = head >= 0 ? head + 1 : lines.Count;
      var added = head >= 0 ? new List<string>() : new List<string> { "[" + Section + "]" + end };
      // A file without an end to its last line keeps it that way, so that undoing gives back the same file.
      bool bare = at > 0 && Ending(lines[at - 1]) == "";
      if (bare) lines[at - 1] += end;
      added.Add(Key + "=" + Off + (bare ? "" : end));
      lines.InsertRange(at, added);
    }
    after = Bytes(lines, wide);
    return null;
  }

  /// Takes back only our own key, and keeps what came into the file since. `after` is null when nothing else is in a file that we made.
  public static string Undo(byte[] now, string was, out byte[] after) {
    after = null;
    if (!IsWas(was)) return "odd";
    bool wide;
    var lines = Lines(now, out wide);
    if (lines == null) return "odd";
    int head, key;
    Find(lines, out head, out key);
    if (key < 0 || Value(lines[key]) != Off) return "gone";
    if (was.StartsWith("value:")) lines[key] = With(lines[key], was.Substring(6));
    else {
      bool last = key == lines.Count - 1 && Ending(lines[key]) == "";
      lines.RemoveAt(key);
      if (was != "section" && lines.Skip(head + 1).TakeWhile(line => !line.TrimStart().StartsWith("[")).All(string.IsNullOrWhiteSpace)) lines.RemoveAt(head);
      if (last && lines.Count > 0) lines[lines.Count - 1] = Text(lines[lines.Count - 1]);
      if (was == "new" && lines.All(string.IsNullOrWhiteSpace)) return null;
    }
    after = Bytes(lines, wide);
    return null;
  }

  static bool IsWas(string was) { return Regex.IsMatch(was, @"\A(new|none|section|value:[\x21-\x7e]{0,40})\z"); }

  /// Windows takes the first part and the first key with these names, in any mix of small and capital letters.
  static void Find(List<string> lines, out int head, out int key) {
    head = key = -1;
    for (int i = 0; i < lines.Count; i++) {
      var line = lines[i].Trim();
      if (line.StartsWith("[")) {
        if (head >= 0) return;
        int close = line.IndexOf(']');
        if (close > 0 && line.Substring(1, close - 1).Trim().Equals(Section, StringComparison.OrdinalIgnoreCase)) head = i;
      } else if (head >= 0) {
        int equals = line.IndexOf('=');
        if (equals < 0 || !line.Substring(0, equals).Trim().Equals(Key, StringComparison.OrdinalIgnoreCase)) continue;
        key = i;
        return;
      }
    }
  }

  static string Ending(string line) { return line.Substring(Text(line).Length); }
  static string Text(string line) { return line.TrimEnd('\r', '\n'); }
  static string Value(string line) { return line.Substring(line.IndexOf('=') + 1).Trim(); }

  static string With(string line, string value) {
    var after = line.Substring(line.IndexOf('=') + 1);
    int start = after.Length - after.TrimStart(' ', '\t').Length;
    return line.Substring(0, line.IndexOf('=') + 1 + start) + value + after.Substring(start + Value(line).Length);
  }

  /// Windows reads these files as UTF-16 when they say so, and else one byte at a time. Those bytes stay as they are. Null for anything else.
  static List<string> Lines(byte[] file, out bool wide) {
    file = file ?? new byte[0];
    wide = file.Length >= 2 && file[0] == 0xFF && file[1] == 0xFE;
    if ((wide && file.Length % 2 != 0) || (file.Length >= 2 && file[0] == 0xFE && file[1] == 0xFF)) return null;
    var text = wide ? Encoding.Unicode.GetString(file, 2, file.Length - 2) : Encoding.GetEncoding(28591).GetString(file);
    if (text.Contains('\0')) return null;
    return Regex.Matches(text, @"[^\r\n]*(\r\n|\n|\r)|[^\r\n]+\z").Cast<Match>().Select(line => line.Value).ToList();
  }

  static byte[] Bytes(List<string> lines, bool wide) {
    var text = string.Concat(lines);
    return wide ? Encoding.Unicode.GetPreamble().Concat(Encoding.Unicode.GetBytes(text)).ToArray() : Encoding.GetEncoding(28591).GetBytes(text);
  }
}
