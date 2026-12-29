// Turns RivaTuner's part for DirectX 10 off in many kinds of files, and undoes it. The last checks let Windows copy real files, in the folder given as the argument, which needs no permission.
using System;
using System.IO;
using System.Linq;
using System.Text;

static class Profiles {
  static int failures;

  static void Check(string what, string got, string expected) {
    if (got == expected) return;
    Console.WriteLine(what + ": expected " + Show(expected) + ", got " + Show(got));
    failures++;
  }

  static string Show(string text) { return text == null ? "nothing" : "\"" + text.Replace("\r", "\\r").Replace("\n", "\\n") + "\""; }
  static byte[] Bytes(string text) { return text == null ? null : Encoding.GetEncoding(28591).GetBytes(text); }
  static string Text(byte[] bytes) { return bytes == null ? null : Encoding.GetEncoding(28591).GetString(bytes); }

  static void Fix(string what, string before, string expected, string expectedWas) {
    byte[] after, back;
    string was;
    Check(what + ", reason", Profile.Fix(Bytes(before), out after, out was), null);
    Check(what, Text(after), expected);
    Check(what + ", what was there", was, expectedWas);
    Check(what + ", undo", Profile.Undo(after, was, out back), null);
    Check(what + ", undone", Text(back), before);
  }

  static void Undo(string what, string now, string was, string expected, string reason = null) {
    byte[] after;
    Check(what + ", reason", Profile.Undo(Bytes(now), was, out after), reason);
    Check(what, Text(after), expected);
  }

  static int Main(string[] args) {
    const string Ours = "[RendererDirect3D10]\r\nEnable=0\r\n";
    byte[] after;
    string was;

    Fix("no file", null, Ours, "new");
    Fix("an empty file", "", Ours, "none");
    Fix("other settings", "[OSD]\r\nZoomRatio=3\r\n", "[OSD]\r\nZoomRatio=3\r\n" + Ours, "none");
    Fix("no end to the last line", "[OSD]\r\nZoomRatio=3", "[OSD]\r\nZoomRatio=3\r\n[RendererDirect3D10]\r\nEnable=0", "none");
    Fix("other line ends", "[OSD]\nA=1\n", "[OSD]\nA=1\n[RendererDirect3D10]\nEnable=0\n", "none");
    Fix("the part without the key", "[RendererDirect3D10]\r\nImplementation=2\r\n[Font]\r\nEnable=1\r\n", "[RendererDirect3D10]\r\nEnable=0\r\nImplementation=2\r\n[Font]\r\nEnable=1\r\n", "section");
    Fix("only the name of the part", "[RendererDirect3D10]", "[RendererDirect3D10]\r\nEnable=0", "section");
    Fix("another value, written with tabs", "; mine\r\n[rendererdirect3d10]\r\n;Enable=5\r\nENABLE\t\t= 1 \r\nVB=1\r\n", "; mine\r\n[rendererdirect3d10]\r\n;Enable=5\r\nENABLE\t\t= 0 \r\nVB=1\r\n", "value:1");
    Fix("no value", "[RendererDirect3D10]\r\nEnable=\r\n", "[RendererDirect3D10]\r\nEnable=0\r\n", "value:");
    Fix("letters of another country", "[Font]\r\nFace=\xC5ngstr\xF6m\r\n", "[Font]\r\nFace=\xC5ngstr\xF6m\r\n" + Ours, "none");
    Check("already off", Profile.Fix(Bytes("[RendererDirect3D10]\r\nEnable\t= 0"), out after, out was), "same");
    Check("not a text file", Profile.Fix(Bytes("a\0b"), out after, out was), "odd");

    var wide = Encoding.Unicode.GetPreamble().Concat(Encoding.Unicode.GetBytes("[OSD]\r\nA=\u0416\r\n")).ToArray();
    Check("UTF-16, reason", Profile.Fix(wide, out after, out was), null);
    Check("UTF-16", Encoding.Unicode.GetString(after, 2, after.Length - 2), "[OSD]\r\nA=\u0416\r\n" + Ours);
    Profile.Undo(after, was, out after);
    Check("UTF-16, undone", Text(after), Text(wide));

    Undo("settings that came since", Ours + "[Framerate]\r\nLimit=60\r\n", "new", "[Framerate]\r\nLimit=60\r\n");
    Undo("more in our part since", "[RendererDirect3D10]\r\nEnable=0\r\nImplementation=2\r\n", "new", "[RendererDirect3D10]\r\nImplementation=2\r\n");
    Undo("turned on again by the user", "[RendererDirect3D10]\r\nEnable=1\r\n", "new", null, "gone");
    Undo("the file is gone", null, "new", null, "gone");
    Undo("a wrong note", Ours, "value:a b", null, "odd");

    var folder = Path.GetFullPath(args[0]);
    foreach (var name in new[] { "dota2.exe", "Baldur's Gate (x64) + 1.exe", "\u00C5land.EXE" }) Check(name, Profile.Place(folder, name), Path.Combine(folder, name + ".cfg"));
    foreach (var name in new[] { "..\\a.exe", "a/b.exe", "C:a.exe", "a.exe:b.exe", "Global", "a.exe ", " a.exe", ".exe", "..exe", "a\n.exe", "a.exe\n", "con.exe", "a*.exe", new string('a', 200) + ".exe" }) Check("the name " + name, Profile.Place(folder, name), null);

    var file = Path.Combine(folder, "Game.exe.cfg");
    Check("Windows writes a new file", Profile.Change(folder, "Game.exe", null, 0), "done new");
    Check("its content", File.ReadAllText(file), Ours);
    Check("a second time", Profile.Change(folder, "Game.exe", null, 0), "same");
    Check("Windows deletes it", Profile.Change(folder, "Game.exe", "new", 0), "done");
    Check("nothing is left", string.Join(" ", Directory.GetFileSystemEntries(folder)), "");
    File.WriteAllText(file, "[OSD]\r\nZoomRatio=3\r\n");
    Check("Windows replaces a file", Profile.Change(folder, "Game.exe", null, 0), "done none");
    Check("the new content", File.ReadAllText(file), "[OSD]\r\nZoomRatio=3\r\n" + Ours);
    Check("and back", Profile.Change(folder, "Game.exe", "none", 0), "done");
    Check("the old content", File.ReadAllText(file), "[OSD]\r\nZoomRatio=3\r\n");
    // Windows cannot write to it, and says nothing on the screen.
    using (new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.Read)) Check("a file in use", Profile.Change(folder, "Game.exe", null, 0), "refused");
    Check("is as it was", File.ReadAllText(file), "[OSD]\r\nZoomRatio=3\r\n");
    return failures;
  }
}
