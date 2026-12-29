// Lets Windows itself copy or delete one file, as Explorer does (IFileOperation). When that needs an administrator, Windows asks, and does it. This program never gets those rights.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

static class Shell {
  [ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IShellItem { }

  /// The order is that of shobjidl_core.h.
  [ComImport, Guid("947aab5f-0a5c-4c13-b4d6-4bf7836fc9f8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileOperation {
    void Advise(IntPtr sink, out uint cookie);
    void Unadvise(uint cookie);
    void SetOperationFlags(uint flags);
    void SetProgressMessage([MarshalAs(UnmanagedType.LPWStr)] string message);
    void SetProgressDialog(IntPtr dialog);
    void SetProperties(IntPtr properties);
    void SetOwnerWindow(IntPtr window);
    void ApplyPropertiesToItem(IShellItem item);
    void ApplyPropertiesToItems(IntPtr items);
    void RenameItem(IShellItem item, [MarshalAs(UnmanagedType.LPWStr)] string name, IntPtr sink);
    void RenameItems(IntPtr items, [MarshalAs(UnmanagedType.LPWStr)] string name);
    void MoveItem(IShellItem item, IShellItem folder, [MarshalAs(UnmanagedType.LPWStr)] string name, IntPtr sink);
    void MoveItems(IntPtr items, IShellItem folder);
    void CopyItem(IShellItem item, IShellItem folder, [MarshalAs(UnmanagedType.LPWStr)] string name, IntPtr sink);
    void CopyItems(IntPtr items, IShellItem folder);
    void DeleteItem(IShellItem item, IntPtr sink);
    void DeleteItems(IntPtr items);
    void NewItem(IShellItem folder, uint attributes, [MarshalAs(UnmanagedType.LPWStr)] string name, [MarshalAs(UnmanagedType.LPWStr)] string template, IntPtr sink);
    [PreserveSig] int PerformOperations();
    [return: MarshalAs(UnmanagedType.Bool)] bool GetAnyOperationsAborted();
  }

  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr context, [MarshalAs(UnmanagedType.LPStruct)] Guid type, out IShellItem item);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr window);

  const uint Silent = 0x4, YesToAll = 0x10, NoRights = 0x800, NoErrors = 0x400, EarlyFailure = 0x100000;
  /// Without it, Windows would not ask for permission either while its other messages are off.
  const uint AskForPermission = 0x40000;

  /// `replace`: the file is there, and the content was made from it. Otherwise Windows asks before it replaces one. True when it was stopped.
  public static bool Write(string folder, string name, byte[] content, bool replace, ulong window) {
    var own = Path.Combine(Path.GetTempPath(), "game-library-" + Guid.NewGuid().ToString("N"));
    Directory.CreateDirectory(own);
    try {
      var file = Path.Combine(own, name);
      File.WriteAllBytes(file, content);
      // Nobody can change it while Windows asks.
      using (new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.Read))
        return Do(window, replace ? YesToAll : 0, operation => operation.CopyItem(Item(file), Item(folder), name, IntPtr.Zero));
    } finally {
      try { Directory.Delete(own, true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
    }
  }

  public static bool Delete(string file, ulong window) {
    return Do(window, YesToAll, operation => operation.DeleteItem(Item(file), IntPtr.Zero));
  }

  static IShellItem Item(string path) {
    IShellItem item;
    SHCreateItemFromParsingName(path, IntPtr.Zero, typeof(IShellItem).GUID, out item);
    return item;
  }

  static bool Do(ulong window, uint flags, Action<IFileOperation> what) {
    bool stopped = true;
    // It works only in a thread of this kind.
    var thread = new Thread(() => {
      try {
        var operation = (IFileOperation)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("3ad05575-8857-4850-9277-11b85bdb8e09")));
        operation.SetOperationFlags(Silent | NoErrors | EarlyFailure | NoRights | AskForPermission | flags);
        // Windows puts its question in front of this one.
        var owner = new IntPtr(unchecked((long)window));
        if (IsWindow(owner)) operation.SetOwnerWindow(owner);
        what(operation);
        stopped = operation.PerformOperations() != 0 || operation.GetAnyOperationsAborted();
      } catch (COMException) { } catch (IOException) { } catch (UnauthorizedAccessException) { }
    });
    thread.SetApartmentState(ApartmentState.STA);
    thread.Start();
    thread.Join();
    return stopped;
  }
}
