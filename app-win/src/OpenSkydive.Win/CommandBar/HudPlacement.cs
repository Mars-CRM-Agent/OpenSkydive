using System.Runtime.InteropServices;
using System.Text.Json;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Persists and computes the command bar's physical-pixel window position (top centre of the monitor under
/// the cursor by default, or the last user-dragged top-left clamped onto the nearest monitor work area).
/// </summary>
public static class HudPlacement
{
    static readonly string FilePath = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "OpenSkydive", "hud-placement.json");

    sealed record SavedPos(int X, int Y);

    public static (int X, int Y)? LoadSaved()
    {
        try
        {
            if (!File.Exists(FilePath)) return null;
            var pos = JsonSerializer.Deserialize<SavedPos>(File.ReadAllText(FilePath));
            return pos is null ? null : (pos.X, pos.Y);
        }
        catch { return null; }
    }

    public static void Save(int x, int y)
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(FilePath)!);
            File.WriteAllText(FilePath, JsonSerializer.Serialize(new SavedPos(x, y)));
        }
        catch { }
    }

    /// <summary>Forgets the user's place: the bar opens at its default place again.</summary>
    public static void Forget()
    {
        try { File.Delete(FilePath); } catch { }
    }

    /// <summary>Moves the bar (HudWindow.Place): the Settings button and openskydive://set go through it.</summary>
    public static Action<BarMove> Move { get; set; } = _ => { };

    /// <summary>
    /// Where the bar opens, and its size there: <paramref name="sizeAt"/> gives the size for a monitor's DPI, because the
    /// monitor it opens on can have another scale than the one it was last on.
    /// </summary>
    public static (int X, int Y, int W, int H) ComputePosition(Func<uint, (int W, int H)> sizeAt)
    {
        if (LoadSaved() is { } s)
        {
            var (w0, h0) = sizeAt(HudWin32.MonitorDpiAt(s.X, s.Y));
            int midX = s.X + w0 / 2, midY = s.Y + h0 / 2;
            var (w, h) = sizeAt(HudWin32.MonitorDpiAt(midX, midY));
            var (x, y) = BarMove.Clamped(s.X, s.Y, w, h, Work(midX, midY));
            return (x, y, w, h);
        }

        HudWin32.GetCursorPos(out var cursor);
        var dpi = HudWin32.MonitorDpiAt(cursor.X, cursor.Y);
        var (cw, ch) = sizeAt(dpi);
        var (cx, cy) = BarMove.Default.Corner(0, 0, cw, ch, Work(cursor.X, cursor.Y), dpi / 96.0);
        return (cx, cy, cw, ch);
    }

    internal static (int Left, int Top, int Right, int Bottom) Work(int x, int y)
    {
        var r = WorkAreaAt(x, y);
        return (r.Left, r.Top, r.Right, r.Bottom);
    }

    internal static HudWin32.RECT WorkAreaAt(int x, int y)
    {
        var mon = HudWin32.MonitorFromPoint(new HudWin32.POINT { X = x, Y = y }, HudWin32.MONITOR_DEFAULTTONEAREST);
        return WorkArea(mon);
    }

    static HudWin32.RECT WorkArea(nint monitor)
    {
        var info = new HudWin32.MONITORINFO { cbSize = Marshal.SizeOf<HudWin32.MONITORINFO>() };
        if (monitor != 0 && HudWin32.GetMonitorInfo(monitor, ref info)) return info.rcWork;
        return new HudWin32.RECT { Left = 0, Top = 0, Right = 1920, Bottom = 1080 };
    }
}
