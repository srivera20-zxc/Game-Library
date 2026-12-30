// Starts a program that the user chose for an automation, and finds what it has started. It knows nothing about games.
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

static class Start {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct Info {
    public int Size; public uint Mask; public IntPtr Window;
    public string Verb, File, Parameters, Directory;
    public int Show; public IntPtr Instance, IdList;
    public string Class; public IntPtr Key; public uint HotKey; public IntPtr Icon, Process;
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool ShellExecuteExW(ref Info info);
  [DllImport("kernel32.dll")] static extern uint GetProcessId(IntPtr process);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr process, uint ms);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr process, out uint code);
  /// Keep the handle of the program, start it before this returns, and leave messages to the app.
  const uint Mask = 0x40 | 0x100 | 0x400;

  /// `--start <show> <folder> <file> <arguments>`, the last three in base64. `show`: 0 hidden, 7 minimised, 4 normal. The last two do not take the focus.
  /// With `runas <file in base64> <SHA-256>` after them, Windows asks for administrator rights. Until the program ends, nobody can change that file, which is the script or the program itself. Says `changed` when it is not the file that the user chose.
  /// Says `started <pid>`, then `ended <code>`. When the program needs an administrator, Windows asks. Says `failed <number of Windows' error>` when it does not start.
  public static int Run(string[] args, TextWriter output) {
    int show;
    bool admin = args.Length == 8 && args[5] == "runas";
    if ((args.Length != 5 && !admin) || !int.TryParse(args[1], out show)) return 2;
    FileStream held = null;
    if (admin) {
      try { held = new FileStream(Text(args[6]), FileMode.Open, FileAccess.Read, FileShare.Read); }
      catch (Exception e) {
        output.WriteLine("failed " + (e is FileNotFoundException || e is DirectoryNotFoundException ? 2 : e is IOException ? 32 : 5)); output.Flush();
        return 1;
      }
      if (Hash(held) != args[7]) { output.WriteLine("changed"); output.Flush(); return 1; }
    }
    var info = new Info { Size = Marshal.SizeOf(typeof(Info)), Mask = Mask, Verb = admin ? "runas" : null, Directory = Text(args[2]), File = Text(args[3]), Parameters = Text(args[4]), Show = show };
    bool ok = false;
    int error = 0;
    // Parts of Windows' shell work only in a thread of this kind.
    var thread = new Thread(() => { ok = ShellExecuteExW(ref info); error = Marshal.GetLastWin32Error(); });
    thread.SetApartmentState(ApartmentState.STA);
    thread.Start();
    thread.Join();
    if (!ok) { output.WriteLine("failed " + error); output.Flush(); return 1; }
    output.WriteLine("started " + (info.Process == IntPtr.Zero ? 0 : GetProcessId(info.Process)));
    output.Flush();
    if (info.Process == IntPtr.Zero) return 0;
    // Nobody waits any more when the input closes. The program stays open.
    new Thread(() => { while (Console.In.Read() >= 0) { } Environment.Exit(0); }) { IsBackground = true }.Start();
    WaitForSingleObject(info.Process, uint.MaxValue);
    uint code;
    if (GetExitCodeProcess(info.Process, out code)) output.WriteLine("ended " + unchecked((int)code));
    output.Flush();
    GC.KeepAlive(held);
    return 0;
  }

  static string Hash(Stream file) { using (var sha = SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(file)).Replace("-", "").ToLowerInvariant(); }
  static string Text(string base64) { return Encoding.UTF8.GetString(Convert.FromBase64String(base64)); }

  /// `--tree <pid> <ms since 1970>...`: the programs that were started with this number at about that time, and all that they have started. A line `one <pid>|<file>` for each.
  /// The time matters, because Windows gives the numbers of closed programs to new ones.
  public static int Tree(string[] args, TextWriter output) {
    const long Before = 3000, After = 15000, Orphans = 120000;
    var all = Programs.All();
    var found = new HashSet<uint>();
    var next = new Queue<Programs.One>();
    for (int i = 1; i + 1 < args.Length; i += 2) {
      uint pid; long at;
      if (!uint.TryParse(args[i], out pid) || pid < 8 || !long.TryParse(args[i + 1], out at)) return 2;
      Programs.One root;
      if (all.TryGetValue(pid, out root) && root.Started >= at - Before && root.Started <= at + After) { if (found.Add(pid)) next.Enqueue(root); }
      // It has closed. What it started in its first minutes still names it.
      else foreach (var one in all.Values)
        if (one.Parent == pid && one.Started >= at - Before && one.Started <= at + Orphans && (root.Pid == 0 || one.Started < root.Started) && found.Add(one.Pid)) next.Enqueue(one);
    }
    while (next.Count > 0) {
      var parent = next.Dequeue();
      foreach (var one in all.Values) if (one.Parent == parent.Pid && one.Started >= parent.Started && found.Add(one.Pid)) next.Enqueue(one);
    }
    foreach (var pid in found) output.WriteLine("one " + pid + "|" + Programs.File(pid));
    output.Flush();
    return 0;
  }
}
