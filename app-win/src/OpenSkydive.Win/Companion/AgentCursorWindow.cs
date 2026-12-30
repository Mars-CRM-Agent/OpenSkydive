using System.Runtime.InteropServices;
using Microsoft.UI.Dispatching;
using OpenSkydive.CommandBar;
using OpenSkydive.Design;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.Companion;

/// <summary>
/// A single click-through, non-activating, per-monitor DPI aware layered Win32 window for one agent cursor.
/// Glides smoothly in virtual-screen physical pixels without moving the real cursor.
/// </summary>
internal sealed partial class AgentCursorWindow : IDisposable
{
    const string ClassName = "OpenSkydiveAgentCursorWnd";
    const uint WS_POPUP = 0x80000000;
    const uint WS_EX_LAYERED = 0x00080000;
    const uint WS_EX_TRANSPARENT = 0x00000020;
    const uint WS_EX_TOPMOST = 0x00000008;
    const uint WS_EX_TOOLWINDOW = 0x00000080;
    const uint WS_EX_NOACTIVATE = 0x08000000;
    const uint ULW_ALPHA = 0x00000002;
    const byte AC_SRC_OVER = 0x00;
    const byte AC_SRC_ALPHA = 0x01;

    static bool classRegistered;
    static readonly WndProcDelegate SharedWndProc = DefWindowProc;

    delegate nint WndProcDelegate(nint hWnd, uint msg, nint wParam, nint lParam);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct WNDCLASSEX
    {
        public uint cbSize, style;
        public WndProcDelegate lpfnWndProc;
        public int cbClsExtra, cbWndExtra;
        public nint hInstance, hIcon, hCursor, hbrBackground;
        public string? lpszMenuName;
        public string lpszClassName;
        public nint hIconSm;
    }

    [StructLayout(LayoutKind.Sequential)] struct SIZE { public int cx, cy; }
    [StructLayout(LayoutKind.Sequential)] struct BLENDFUNCTION { public byte BlendOp, BlendFlags, SourceConstantAlpha, AlphaFormat; }
    [StructLayout(LayoutKind.Sequential)]
    struct BITMAPINFOHEADER
    {
        public uint biSize;
        public int biWidth, biHeight;
        public ushort biPlanes, biBitCount;
        public uint biCompression, biSizeImage;
        public int biXPelsPerMeter, biYPelsPerMeter;
        public uint biClrUsed, biClrImportant;
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern ushort RegisterClassEx(ref WNDCLASSEX lpwcx);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern nint CreateWindowEx(uint exStyle, string lpClassName, string lpWindowName, uint style,
        int x, int y, int nWidth, int nHeight, nint hWndParent, nint hMenu, nint hInstance, nint lpParam);
    [DllImport("user32.dll")] static extern bool DestroyWindow(nint hWnd);
    [DllImport("user32.dll")] static extern nint DefWindowProc(nint hWnd, uint msg, nint wParam, nint lParam);
    [DllImport("user32.dll")] static extern nint GetDC(nint hWnd);
    [DllImport("user32.dll")] static extern int ReleaseDC(nint hWnd, nint hDC);
    [DllImport("user32.dll")]
    static extern bool UpdateLayeredWindow(nint hWnd, nint hdcDst, ref HudWin32.POINT pptDst, ref SIZE psize,
        nint hdcSrc, ref HudWin32.POINT pptSrc, uint crKey, ref BLENDFUNCTION pblend, uint dwFlags);
    [DllImport("gdi32.dll")] static extern nint CreateCompatibleDC(nint hdc);
    [DllImport("gdi32.dll")] static extern bool DeleteDC(nint hdc);
    [DllImport("gdi32.dll")] static extern nint SelectObject(nint hdc, nint h);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(nint ho);
    [DllImport("gdi32.dll")] static extern nint CreateDIBSection(nint hdc, ref BITMAPINFOHEADER pbmi, uint usage, out nint ppvBits, nint hSection, uint offset);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern nint GetModuleHandle(string? lpModuleName);

    readonly DispatcherQueue dispatcher;
    readonly int slot;
    nint hwnd;
    uint bitmapDpi;
    bool visible;
    DispatcherQueueTimer? glideTimer, hideTimer;
    CursorKey? requested;
    readonly record struct CursorKey(string Agent, CursorTint Tint, bool Dark, uint Dpi);

    public CursorTint Tint { get; }
    public Action? Dismissed { get; set; }

    public AgentCursorWindow(DispatcherQueue dispatcher, CursorTint tint, int slot)
    {
        this.dispatcher = dispatcher;
        Tint = tint;
        this.slot = slot;
        EnsureClass();
        hwnd = CreateWindowEx(
            WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
            ClassName, "OpenSkydive Cursor", WS_POPUP, 0, 0, 1, 1, 0, 0, GetModuleHandle(null), 0);
    }

    public void Follow(string agent, ScreenPoint? pointPx)
    {
        if (hwnd == 0) return;
        if (pointPx is null && target is null)
        {
            HudWin32.GetCursorPos(out var m);
            var step = slot % 4;
            pointPx = new ScreenPoint(m.X + 36 + step * 24, m.Y + 36 + step * 28);
        }
        var next = pointPx ?? target!.Value;
        if (departing) followUp = next;
        var moved = !departing && target != next;
        if (moved)
        {
            target = next;
            position ??= next;
            if (visible) StartGlide(false);
        }
        // Captions belong to the status pill. The pointer pixels depend only on these four values.
        var dpi = !departing && !moved && requested is { } prior ? prior.Dpi :
            HudWin32.MonitorDpiAt((int)Math.Round(next.X), (int)Math.Round(next.Y));
        var key = new CursorKey(agent, Tint, DesignTheme.IsDark, dpi);
        if (requested == key) return;
        landing = null;
        requested = key;
        RenderAsync(key);
    }

    public void DismissAfter(double seconds)
    {
        if (hideTimer is null)
        {
            hideTimer = dispatcher.CreateTimer();
            hideTimer.IsRepeating = false;
            hideTimer.Tick += (_, _) => { if (hwnd != 0) { Dispose(); Dismissed?.Invoke(); } };
        }
        hideTimer.Stop();
        hideTimer.Interval = TimeSpan.FromSeconds(Math.Max(0.1, seconds));
        hideTimer.Start();
    }

    internal sealed record Bitmap(uint Dpi, byte[] Pixels, int Width, int Height);
    static (CursorKey Key, Bitmap Image)? lastAgent;

    async void RenderAsync(CursorKey key)
    {
        if (lastAgent is { } cached && cached.Key == key) { Ready(cached.Image); return; }
        try
        {
            var (pixels, w, h) = await Task.Run(() =>
                AgentCursorRenderer.Render(key.Agent, key.Tint, key.Dark, key.Dpi)).ConfigureAwait(false);
            dispatcher.TryEnqueue(() =>
            {
                if (hwnd == 0 || key != requested) return;
                var bitmap = new Bitmap(key.Dpi, pixels, w, h);
                lastAgent = (key, bitmap);
                Ready(bitmap);
            });
        }
        catch (Exception ex)
        {
            dispatcher.TryEnqueue(() => { if (requested == key) requested = null; });
            CrashLog.Write("cursor render", ex);
        }
    }

    void Ready(Bitmap image)
    {
        if (departing) landing = image;
        else { flightImage = false; Present(image); }
    }

    void Present(Bitmap image)
    {
        var (dpi, pixels, w, h) = image;
        var screenDc = GetDC(0);
        var memDc = CreateCompatibleDC(screenDc);
        var bmi = new BITMAPINFOHEADER
        {
            biSize = (uint)Marshal.SizeOf<BITMAPINFOHEADER>(),
            biWidth = w,
            biHeight = -h, // top-down DIB
            biPlanes = 1,
            biBitCount = 32,
        };
        var hBmp = CreateDIBSection(memDc, ref bmi, 0, out var bits, 0, 0);
        var drawn = false;
        if (hBmp != 0 && bits != 0)
        {
            Marshal.Copy(pixels, 0, bits, Math.Min(pixels.Length, w * h * 4));
            var old = SelectObject(memDc, hBmp);
            var dst = WindowPosition(position!.Value, dpi);
            var src = new HudWin32.POINT { X = 0, Y = 0 };
            var size = new SIZE { cx = w, cy = h };
            var blend = new BLENDFUNCTION { BlendOp = AC_SRC_OVER, SourceConstantAlpha = 255, AlphaFormat = AC_SRC_ALPHA };
            drawn = UpdateLayeredWindow(hwnd, screenDc, ref dst, ref size, memDc, ref src, 0, ref blend, ULW_ALPHA);
            SelectObject(memDc, old);
        }
        if (hBmp != 0) DeleteObject(hBmp);
        DeleteDC(memDc);
        ReleaseDC(0, screenDc);
        if (!drawn) { requested = null; return; }
        bitmapDpi = dpi;
        if (visible) return;
        visible = true;
        HudWin32.ShowWindow(hwnd, HudWin32.SW_SHOWNOACTIVATE);
        if (position != target || departing) StartGlide(departing);
    }

    static void EnsureClass()
    {
        if (classRegistered) return;
        var wc = new WNDCLASSEX
        {
            cbSize = (uint)Marshal.SizeOf<WNDCLASSEX>(),
            lpfnWndProc = SharedWndProc,
            hInstance = GetModuleHandle(null),
            lpszClassName = ClassName,
        };
        RegisterClassEx(ref wc);
        classRegistered = true;
    }

    public void Dispose()
    {
        glideTimer?.Stop(); glideTimer = null;
        hideTimer?.Stop(); hideTimer = null;
        if (hwnd != 0) { DestroyWindow(hwnd); hwnd = 0; }
        requested = null;
        visible = false;
    }
}
