// Whether a game controller is connected that the app can use: one that Windows treats as an Xbox controller, or one of those that Chromium knows.
// Any other joystick does not count, because some keyboards call themselves one. It opens no device.
using System;
using System.Runtime.InteropServices;

static class Pads {
  [StructLayout(LayoutKind.Sequential)] struct Device { public IntPtr Handle; public uint Kind; }
  /// RID_DEVICE_INFO, for a device that is neither a mouse nor a keyboard.
  [StructLayout(LayoutKind.Sequential, Size = 32)] struct Info { public uint Size, Kind, Vendor, Product; }
  [StructLayout(LayoutKind.Sequential, Size = 16)] struct State { public uint Packet; }
  [DllImport("xinput1_4.dll")] static extern uint XInputGetState(uint slot, out State state);
  [DllImport("user32.dll")] static extern uint GetRawInputDeviceList([Out] Device[] list, ref uint count, uint size);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint GetRawInputDeviceInfoW(IntPtr device, uint what, ref Info info, ref uint size);
  const uint Failed = 0xFFFFFFFF, Hid = 2, DeviceInfo = 0x2000000b;

  /// Vendor and product, from Chromium's gamepad_standard_mappings_win.cc. PlayStation's start with 054c.
  static readonly uint[] Known = {
    0x0000ff00, 0x0a5c8502, 0x00790011, 0x0f0d00c1, 0x045e0b20, 0x045e0b21, 0x045e0b22, 0x046dc216, 0x046dc218, 0x046dc219, 0x054c05c4, 0x054c09cc,
    0x054c0ba0, 0x054c0ce6, 0x054c0df2, 0x054c0e5f, 0x057e2006, 0x057e2007, 0x057e2009, 0x057e200e, 0x05832060, 0x09557210, 0x09557214, 0x0b054500,
    0x0b430005, 0x15320900, 0x18d12c40, 0x18d19400, 0x20d66271, 0x23781008, 0x2378100a, 0x28360001, 0x2ca31020, 0x2e957725, 0x66660667, 0x66669401
  };

  public static bool Any() {
    State state;
    for (uint slot = 0; slot < 4; slot++) if (XInputGetState(slot, out state) == 0) return true;

    uint each = (uint)Marshal.SizeOf(typeof(Device)), count = 0;
    GetRawInputDeviceList(null, ref count, each);
    // Some room, because one can be connected in between.
    count += 16;
    var list = new Device[count];
    uint found = GetRawInputDeviceList(list, ref count, each);
    if (found == Failed) throw new InvalidOperationException("Windows gave no list of devices.");
    for (uint i = 0; i < found; i++) {
      if (list[i].Kind != Hid) continue;
      uint size = 32;
      var info = new Info { Size = size };
      if (GetRawInputDeviceInfoW(list[i].Handle, DeviceInfo, ref info, ref size) == Failed) continue;
      if (Array.IndexOf(Known, info.Vendor << 16 | info.Product) >= 0) return true;
    }
    return false;
  }
}
