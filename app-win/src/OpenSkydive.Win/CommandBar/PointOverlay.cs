using System.Numerics;
using System.Runtime.InteropServices;
using Microsoft.Graphics.Canvas;
using Microsoft.Graphics.Canvas.Text;
using Microsoft.UI.Dispatching;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Live point marks, the Windows twin of PointOverlay.swift: each point shot shows on screen once the
/// service has its raw capture (POST /point early), so a ring is never in its own shot. Every mark is one
/// click-through, non-activating, topmost layered window (like the agent cursor) holding a numbered red
/// ring and, below it, a bubble with the words; the newest bubble follows what is heard. WindowFromPoint
/// passes through WS_EX_TRANSPARENT layered windows, and PointerContext skips our own process anyway.
/// Positions are physical pixels; each mark renders at its monitor's DPI.
/// </summary>
internal sealed class PointOverlay
{
    readonly DispatcherQueue dispatcher;
    readonly List<MarkWindow> marks = [];
    DispatcherQueueTimer? fadeTimer;
    // Kept here: a timer held only by its own Tick closure is collected and stops ticking.
    readonly List<DispatcherQueueTimer> popTimers = [];

    public PointOverlay(DispatcherQueue dispatcher) { this.dispatcher = dispatcher; }

    /// <summary>Rings on screen now.</summary>
    public int Count => marks.Count;

    /// <summary>A shot was taken at (x, y) physical pixels.</summary>
    public void Add(int n, int x, int y, string words)
    {
        fadeTimer?.Stop();
        var m = new MarkWindow(n, x, y, words);
        if (!m.Created) { CrashLog.Write($"point overlay: mark {n} window not created (error {Marshal.GetLastWin32Error()})", null); return; }
        marks.Add(m);
        var born = DateTime.UtcNow;
        try { m.Render(0.05); } catch (Exception e) { CrashLog.Write($"point overlay: mark {n} not drawn", e); }
        var pop = dispatcher.CreateTimer();
        popTimers.Add(pop);
        pop.Interval = TimeSpan.FromMilliseconds(16);
        pop.Tick += (_, _) =>
        {
            var t = Math.Min(1.0, (DateTime.UtcNow - born).TotalSeconds / 0.25);
            try { m.Render(1 - Math.Pow(1 - t, 3)); }
            catch (Exception e) { pop.Stop(); CrashLog.Write($"point overlay: mark {n} not drawn", e); return; }
            if (t >= 1) { pop.Stop(); popTimers.Remove(pop); }
        };
        pop.Start();
    }

    /// <summary>What is heard so far: the newest bubble follows it.</summary>
    public void Heard(string words)
    {
        if (marks.Count == 0) return;
        marks[^1].SetWords(words);
    }

    /// <summary>The take ended: the marks stay a moment, then fade out.</summary>
    public void Finish(double seconds = 3)
    {
        if (marks.Count == 0) return;
        fadeTimer?.Stop();
        var start = DateTime.UtcNow.AddSeconds(seconds);
        fadeTimer = dispatcher.CreateTimer();
        fadeTimer.Interval = TimeSpan.FromMilliseconds(33);
        fadeTimer.Tick += (_, _) =>
        {
            var t = (DateTime.UtcNow - start).TotalSeconds / 0.4;
            if (t < 0) return;
            if (t >= 1) { Clear(); return; }
            foreach (var m in marks) m.Render(1 - t);
        };
        fadeTimer.Start();
    }

    public void Clear()
    {
        fadeTimer?.Stop(); fadeTimer = null;
        foreach (var p in popTimers) p.Stop();
        popTimers.Clear();
        foreach (var m in marks) m.Dispose();
        marks.Clear();
    }

    /// <summary>One mark's layered window: ring centred on the point, bubble below it.</summary>
    sealed class MarkWindow : IDisposable
    {
        const string ClassName = "OpenSkydivePointMarkWnd";
        const float R = 46f, Badge = 15f, BubbleMax = 360f, Pad = 14f;
        static bool registered;
        static readonly WndProc Proc = DefWindowProc;
        static readonly Color Red = Color.FromArgb(255, 255, 59, 48);

        readonly int n, x, y;
        readonly uint dpi;
        string words;
        double alpha;
        bool reported;
        nint hwnd;

        public MarkWindow(int n, int x, int y, string words)
        {
            this.n = n; this.x = x; this.y = y; this.words = words;
            dpi = HudWin32.MonitorDpiAt(x, y);
            Register();
            hwnd = CreateWindowEx(0x00080000 | 0x00000020 | 0x00000008 | 0x00000080 | 0x08000000, // layered, transparent, topmost, tool, no-activate
                ClassName, "OpenSkydive Point", 0x80000000, 0, 0, 1, 1, 0, 0, GetModuleHandle(null), 0);
        }

        public bool Created => hwnd != 0;

        public void SetWords(string w) { if (w == words) return; words = w; try { Render(alpha); } catch (Exception e) { CrashLog.Write("point overlay: words not drawn", e); } }

        public void Render(double a)
        {
            if (hwnd == 0) return;
            alpha = a;
            var s = Math.Max(1f, dpi / 96f);
            var device = CanvasDevice.GetSharedDevice();
            using var fmt = new CanvasTextFormat { FontFamily = "Microsoft YaHei UI", FontSize = 17, WordWrapping = CanvasWordWrapping.Wrap };
            using var layout = string.IsNullOrEmpty(words) ? null : new CanvasTextLayout(device, words, fmt, BubbleMax - 2 * Pad, 400);
            var bw = layout is null ? 0f : (float)layout.LayoutBounds.Width + 2 * Pad;
            var bh = layout is null ? 0f : (float)layout.LayoutBounds.Height + 2 * 8;
            var w = Math.Max(2 * R + 2 * Badge + 12, bw) + 8;
            var h = 2 * R + 2 * Badge + (bh > 0 ? 12 + bh : 0) + 8;
            var cx = w / 2; var cy = Badge + 4 + R;
            using var target = new CanvasRenderTarget(device, w, h, dpi);
            using (var ds = target.CreateDrawingSession())
            {
                ds.Clear(Color.FromArgb(0, 0, 0, 0));
                var k = (byte)Math.Round(Math.Clamp(a, 0, 1) * 255);
                ds.DrawCircle(cx, cy, R, Color.FromArgb((byte)(k * 0.9), 255, 255, 255), 9);
                ds.DrawCircle(cx, cy, R, Color.FromArgb(k, Red.R, Red.G, Red.B), 5);
                var b = new Vector2(cx + R * 0.72f, cy - R * 0.72f);
                ds.FillCircle(b, Badge, Color.FromArgb(k, Red.R, Red.G, Red.B));
                using var num = new CanvasTextFormat { FontFamily = "Segoe UI", FontSize = 13, FontWeight = Microsoft.UI.Text.FontWeights.Bold,
                    HorizontalAlignment = CanvasHorizontalAlignment.Center, VerticalAlignment = CanvasVerticalAlignment.Center };
                ds.DrawText(n.ToString(), new Windows.Foundation.Rect(b.X - Badge, b.Y - Badge, 2 * Badge, 2 * Badge), Color.FromArgb(k, 255, 255, 255), num);
                if (layout is not null)
                {
                    var top = cy + R + 12;
                    ds.FillRoundedRectangle(new Windows.Foundation.Rect((w - bw) / 2, top, bw, bh), 10, 10, Color.FromArgb((byte)(k * 0.86), 28, 28, 30));
                    ds.DrawTextLayout(layout, (w - bw) / 2 + Pad, top + 8, Color.FromArgb(k, 255, 255, 255));
                }
            }
            var px = target.GetPixelBytes();
            var wPx = (int)target.SizeInPixels.Width; var hPx = (int)target.SizeInPixels.Height;
            Present(px, wPx, hPx, x - (int)Math.Round(cx * s), y - (int)Math.Round(cy * s));
        }

        void Present(byte[] pixels, int w, int h, int left, int top)
        {
            var screenDc = GetDC(0);
            var memDc = CreateCompatibleDC(screenDc);
            var bmi = new BITMAPINFOHEADER { biSize = (uint)Marshal.SizeOf<BITMAPINFOHEADER>(), biWidth = w, biHeight = -h, biPlanes = 1, biBitCount = 32 };
            var hBmp = CreateDIBSection(memDc, ref bmi, 0, out var bits, 0, 0);
            if (hBmp != 0 && bits != 0)
            {
                Marshal.Copy(pixels, 0, bits, Math.Min(pixels.Length, w * h * 4));
                var old = SelectObject(memDc, hBmp);
                var dst = new HudWin32.POINT { X = left, Y = top };
                var src = new HudWin32.POINT { X = 0, Y = 0 };
                var size = new SIZE { cx = w, cy = h };
                var blend = new BLENDFUNCTION { BlendOp = 0, SourceConstantAlpha = 255, AlphaFormat = 1 };
                if (!UpdateLayeredWindow(hwnd, screenDc, ref dst, ref size, memDc, ref src, 0, ref blend, 2) && !reported)
                {
                    reported = true;
                    CrashLog.Write($"point overlay: UpdateLayeredWindow failed (error {Marshal.GetLastWin32Error()}, {w}x{h} at {left},{top})", null);
                }
                SelectObject(memDc, old);
                DeleteObject(hBmp);
                HudWin32.SetWindowPos(hwnd, HudWin32.HWND_TOPMOST, left, top, w, h, HudWin32.SWP_NOACTIVATE | HudWin32.SWP_SHOWWINDOW);
            }
            DeleteDC(memDc);
            ReleaseDC(0, screenDc);
        }

        public void Dispose() { if (hwnd != 0) { DestroyWindow(hwnd); hwnd = 0; } }

        static void Register()
        {
            if (registered) return;
            var wc = new WNDCLASSEX { cbSize = (uint)Marshal.SizeOf<WNDCLASSEX>(), lpfnWndProc = Proc, hInstance = GetModuleHandle(null), lpszClassName = ClassName };
            RegisterClassEx(ref wc);
            registered = true;
        }

        delegate nint WndProc(nint hWnd, uint msg, nint wParam, nint lParam);
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        struct WNDCLASSEX
        {
            public uint cbSize, style; public WndProc lpfnWndProc; public int cbClsExtra, cbWndExtra;
            public nint hInstance, hIcon, hCursor, hbrBackground; public string? lpszMenuName; public string lpszClassName; public nint hIconSm;
        }
        [StructLayout(LayoutKind.Sequential)] struct SIZE { public int cx, cy; }
        [StructLayout(LayoutKind.Sequential)] struct BLENDFUNCTION { public byte BlendOp, BlendFlags, SourceConstantAlpha, AlphaFormat; }
        [StructLayout(LayoutKind.Sequential)]
        struct BITMAPINFOHEADER
        {
            public uint biSize; public int biWidth, biHeight; public ushort biPlanes, biBitCount;
            public uint biCompression, biSizeImage; public int biXPelsPerMeter, biYPelsPerMeter; public uint biClrUsed, biClrImportant;
        }
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern ushort RegisterClassEx(ref WNDCLASSEX c);
        [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern nint CreateWindowEx(uint ex, string cls, string name, uint style, int x, int y, int w, int h, nint parent, nint menu, nint inst, nint param);
        [DllImport("user32.dll")] static extern bool DestroyWindow(nint h);
        [DllImport("user32.dll")] static extern nint DefWindowProc(nint h, uint m, nint w, nint l);
        [DllImport("user32.dll")] static extern nint GetDC(nint h);
        [DllImport("user32.dll")] static extern int ReleaseDC(nint h, nint dc);
        [DllImport("user32.dll", SetLastError = true)]
        static extern bool UpdateLayeredWindow(nint h, nint dst, ref HudWin32.POINT pDst, ref SIZE size, nint src, ref HudWin32.POINT pSrc, uint key, ref BLENDFUNCTION blend, uint flags);
        [DllImport("gdi32.dll")] static extern nint CreateCompatibleDC(nint dc);
        [DllImport("gdi32.dll")] static extern bool DeleteDC(nint dc);
        [DllImport("gdi32.dll")] static extern nint SelectObject(nint dc, nint h);
        [DllImport("gdi32.dll")] static extern bool DeleteObject(nint h);
        [DllImport("gdi32.dll")] static extern nint CreateDIBSection(nint dc, ref BITMAPINFOHEADER bmi, uint usage, out nint bits, nint section, uint offset);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern nint GetModuleHandle(string? name);
    }
}
