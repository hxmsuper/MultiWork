using System.Runtime.InteropServices;
using System.Text.Json;

// Attended display-bound input. No clipboard, shortcuts, command or file API.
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
        [FieldOffset(16)] public int mouseData;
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
            if (!Testing) CGEventPost(0, ev);
        }
        finally { CFRelease(ev); }
    }
    public record Display(long Id, int X, int Y, int Width, int Height);
    [DllImport(CG, EntryPoint = "CGGetActiveDisplayList")] static extern int Displays(uint max, [Out] uint[] displays, out uint count);
    [DllImport(CG)] static extern IntPtr CGEventCreateScrollWheelEvent2(IntPtr source, uint units, uint count, int delta, int second, int third);
    [DllImport(CG)] static extern void CGEventSetFlags(IntPtr ev, ulong flags);
    [StructLayout(LayoutKind.Sequential)] struct Bounds { public int left, top, right, bottom; }
    delegate bool Monitor(IntPtr handle, IntPtr dc, ref Bounds r, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr clip, Monitor callback, IntPtr data);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
    public static Display[] Layout()
    {
        if (Testing) return [new(1, 0, 0, 1920, 1080), new(2, -1280, 0, 1280, 720)];
        var result = new List<Display>();
        if (OperatingSystem.IsWindows())
        {
            var old = SetThreadDpiAwarenessContext(-4);
            try
            {
                if (!EnumDisplayMonitors(0, 0, (IntPtr h, IntPtr dc, ref Bounds b, IntPtr data) =>
                {
                    result.Add(new(h.ToInt64(), b.left, b.top, b.right - b.left, b.bottom - b.top)); return true;
                }, 0)) throw new IOException();
            }
            finally { if (old != 0) SetThreadDpiAwarenessContext(old); }
        }
        else if (OperatingSystem.IsMacOS())
        {
            var ids = new uint[32];
            if (Displays(32, ids, out uint n) != 0) throw new IOException();
            foreach (var id in ids.Take((int)n))
            {
                var b = CGDisplayBounds(id);
                result.Add(new(id, (int)b.origin.x, (int)b.origin.y, (int)b.size.x, (int)b.size.y));
            }
        }
        return result.OrderBy(d => d.X).ThenBy(d => d.Y).ToArray();
    }
    public static bool Ready() => Testing || OperatingSystem.IsWindows() || OperatingSystem.IsMacOS() && CGPreflightPostEventAccess() != 0;
    static void Chord(string? name)
    {
        (int win, int mac, bool shift, bool tab) = name switch
        {
            "copy" => (0x43, 8, false, false),
            "paste" => (0x56, 9, false, false),
            "undo" => (0x5A, 6, false, false),
            "redo" => (0x5A, 6, true, false),
            "select" => (0x41, 0, false, false),
            "find" => (0x46, 3, false, false),
            "save" => (0x53, 1, false, false),
            "tab" => (9, 48, false, true),
            "backtab" => (9, 48, true, true),
            "next" => (9, 48, false, false),
            "previous" => (9, 48, true, false),
            _ => throw new InvalidDataException()
        };
        if (Testing) { Console.WriteLine("TEST input shortcut " + name); if (!OperatingSystem.IsMacOS()) return; }
        if (OperatingSystem.IsWindows())
        {
            var keys = new List<ushort>();
            if (!tab) keys.Add(17);
            if (shift) keys.Add(16);
            keys.Add((ushort)win);
            var release = keys.AsEnumerable().Reverse().Select(k => new Input { type = 1, key = k, keyFlags = 2 }).ToArray();
            try { Windows(keys.Select(k => new Input { type = 1, key = k }).Concat(release).ToArray()); }
            catch { Windows(release); throw; }
        }
        else
        {
            ulong flags = (shift ? 1UL << 17 : 0) | (tab ? 0 : name is "next" or "previous" ? 1UL << 18 : 1UL << 20);
            foreach (byte down in new byte[] { 1, 0 })
            {
                var ev = CGEventCreateKeyboardEvent(0, (ushort)mac, down);
                if (ev == 0) throw new IOException();
                CGEventSetFlags(ev, flags); Mac(ev);
            }
        }
    }
    public static void Apply(JsonElement input, Display display)
    {
        if (!Ready()) throw new IOException();
        var kind = input.GetProperty("kind").GetString();
        if (kind == "shortcut") { Chord(input.GetProperty("key").GetString()); return; }
        if (kind is "tap" or "wheel" or "drag")
        {
            Point Location(string a, string b)
            {
                double x = input.GetProperty(a).GetDouble(), y = input.GetProperty(b).GetDouble();
                if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) throw new InvalidDataException();
                return new() { x = display.X + x * (display.Width - 1), y = display.Y + y * (display.Height - 1) };
            }
            var start = Location("x", "y");
            var end = kind == "drag" ? Location("toX", "toY") : start;
            var delta = kind == "wheel" ? input.GetProperty("steps").GetInt32() : 0;
            if (Math.Abs((long)delta) > 8) throw new InvalidDataException();
            if (Testing) { Console.WriteLine($"TEST input {kind} display {display.Id} at {Math.Round(start.x)},{Math.Round(start.y)}"); if (!OperatingSystem.IsMacOS()) return; }
            bool win = OperatingSystem.IsWindows();
            var old = win ? SetThreadDpiAwarenessContext(-4) : IntPtr.Zero;
            var current = start;
            void Move(Point point, bool drag)
            {
                if (win) { if (!SetCursorPos((int)Math.Round(point.x), (int)Math.Round(point.y))) throw new IOException(); }
                else Mac(CGEventCreateMouseEvent(0, drag ? 6u : 5u, point, 0));
                current = point;
            }
            try
            {
                Move(start, false);
                if (kind == "wheel")
                {
                    if (win) Windows(new Input { mouseFlags = 0x800, mouseData = 120 * delta });
                    else Mac(CGEventCreateScrollWheelEvent2(0, 1, 1, delta, 0, 0));
                    return;
                }
                try
                {
                    if (win) Windows(new Input { mouseFlags = 2 }); else Mac(CGEventCreateMouseEvent(0, 1, start, 0));
                    if (kind == "drag") for (int i = 1; i <= 16; i++)
                    {
                        Thread.Sleep(12);
                        Move(new Point { x = start.x + (end.x - start.x) * i / 16, y = start.y + (end.y - start.y) * i / 16 }, true);
                    }
                }
                finally
                {
                    if (win) Windows(new Input { mouseFlags = 4 }); else Mac(CGEventCreateMouseEvent(0, 2, current, 0));
                }
            }
            finally { if (old != 0) SetThreadDpiAwarenessContext(old); }
            return;
        }
        if (kind is not ("text" or "enter" or "backspace")) throw new InvalidDataException();
        var value = kind == "text" ? input.GetProperty("text").GetString() : null;
        if (kind == "text" && (string.IsNullOrEmpty(value) || value.Length > 160 || value.Any(char.IsControl))) throw new InvalidDataException();
        if (Testing) { Console.WriteLine("TEST input " + kind); if (!OperatingSystem.IsMacOS()) return; }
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
