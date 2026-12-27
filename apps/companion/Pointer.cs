using System.Runtime.InteropServices;
using System.Text.Json;

// Attended single-monitor input. No clipboard, shortcuts, command or file API.
static class Pointer
{
    static bool Testing => Environment.GetEnvironmentVariable("MULTIWORK_BROWSER_TEST") == "1";
    const string CG = "/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics";
    const string CF = "/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation";
    [StructLayout(LayoutKind.Sequential)] struct Point { public double x, y; }
    [StructLayout(LayoutKind.Sequential)] struct Rect { public Point origin, size; }
    [DllImport(CG)] static extern int CGGetActiveDisplayList(uint max, IntPtr displays, out uint count);
    [DllImport(CG)] static extern uint CGMainDisplayID();
    [DllImport(CG)] static extern Rect CGDisplayBounds(uint display);
    [DllImport(CG)] static extern byte CGPreflightPostEventAccess();
    [DllImport(CG)] static extern IntPtr CGEventCreateMouseEvent(IntPtr source, uint kind, Point point, uint button);
    [DllImport(CG)] static extern IntPtr CGEventCreateKeyboardEvent(IntPtr source, ushort code, byte down);
    [DllImport(CG)] static extern void CGEventKeyboardSetUnicodeString(IntPtr ev, nuint length, [MarshalAs(UnmanagedType.LPWStr)] string text);
    [DllImport(CG)] static extern void CGEventPost(uint tap, IntPtr ev);
    [DllImport(CF)] static extern void CFRelease(IntPtr ev);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern uint SendInput(uint count, Input[] inputs, int size);
    [StructLayout(LayoutKind.Explicit, Size = 40)]
    struct Input
    {
        [FieldOffset(0)] public uint type;
        [FieldOffset(8)] public ushort key;
        [FieldOffset(10)] public ushort scan;
        [FieldOffset(12)] public uint keyFlags;
        [FieldOffset(20)] public uint mouseFlags;
    }
    static void Windows(params Input[] items)
    {
        if (SendInput((uint)items.Length, items, Marshal.SizeOf<Input>()) != items.Length) throw new IOException();
    }
    static void Mac(IntPtr ev, string? text = null)
    {
        if (ev == IntPtr.Zero) throw new IOException();
        try
        {
            if (text != null) CGEventKeyboardSetUnicodeString(ev, (nuint)text.Length, text);
            CGEventPost(0, ev);
        }
        finally { CFRelease(ev); }
    }
    public static bool Ready() => Testing || (OperatingSystem.IsWindows() ? GetSystemMetrics(80) == 1 :
        OperatingSystem.IsMacOS() && CGGetActiveDisplayList(0, IntPtr.Zero, out var count) == 0 && count == 1 && CGPreflightPostEventAccess() != 0);
    public static void Apply(JsonElement input)
    {
        if (!Ready()) throw new IOException();
        var kind = input.GetProperty("kind").GetString();
        if (kind == "tap")
        {
            double x = input.GetProperty("x").GetDouble(), y = input.GetProperty("y").GetDouble();
            if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) throw new InvalidDataException();
            if (Testing) { Console.WriteLine("TEST input tap"); return; }
            if (OperatingSystem.IsWindows())
            {
                if (!SetCursorPos((int)(x * (GetSystemMetrics(0) - 1)), (int)(y * (GetSystemMetrics(1) - 1)))) throw new IOException();
                Windows(new Input { mouseFlags = 2 }, new Input { mouseFlags = 4 });
            }
            else
            {
                var size = CGDisplayBounds(CGMainDisplayID()).size;
                Point pt = new() { x = x * (size.x - 1), y = y * (size.y - 1) };
                foreach (uint action in new uint[] { 5, 1, 2 }) Mac(CGEventCreateMouseEvent(IntPtr.Zero, action, pt, 0));
            }
            return;
        }
        if (kind is not ("text" or "enter" or "backspace")) throw new InvalidDataException();
        var value = kind == "text" ? input.GetProperty("text").GetString() : null;
        if (kind == "text" && (string.IsNullOrEmpty(value) || value.Length > 160 || value.Any(char.IsControl))) throw new InvalidDataException();
        if (Testing) { Console.WriteLine("TEST input " + kind); return; }
        if (OperatingSystem.IsWindows())
        {
            if (value == null) { ushort key = (ushort)(kind == "enter" ? 13 : 8); Windows(new Input { type = 1, key = key }, new Input { type = 1, key = key, keyFlags = 2 }); }
            else Windows(value.SelectMany(c => new[] { new Input { type = 1, scan = c, keyFlags = 4 }, new Input { type = 1, scan = c, keyFlags = 6 } }).ToArray());
        }
        else
        {
            ushort code = (ushort)(kind == "enter" ? 36 : kind == "backspace" ? 51 : 0);
            foreach (var piece in value == null ? new string?[] { null } : value.EnumerateRunes().Select(r => (string?)r.ToString()))
            {
                Mac(CGEventCreateKeyboardEvent(IntPtr.Zero, code, 1), piece);
                Mac(CGEventCreateKeyboardEvent(IntPtr.Zero, code, 0), piece);
            }
        }
    }
}
