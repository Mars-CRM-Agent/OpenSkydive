using System.Runtime.InteropServices;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Win32 for the screen board's layered windows (BoardOverlay): a premultiplied BGRA bitmap goes on screen with
/// UpdateLayeredWindow at a position in physical pixels, topmost and never activated, the way the point marks do it.
/// </summary>
internal static class Layered
{
    public delegate nint WndProc(nint hWnd, uint msg, nint wParam, nint lParam);

    public static void Register(string name, WndProc proc)
    {
        var wc = new WNDCLASSEX { cbSize = (uint)Marshal.SizeOf<WNDCLASSEX>(), lpfnWndProc = proc, hInstance = GetModuleHandle(null), lpszClassName = name };
        RegisterClassEx(ref wc);
    }

    static bool reported;

    /// <summary>Puts the pixels (w x h, BGRA premultiplied) at (left, top); show false keeps the window hidden.</summary>
    public static void Present(nint hwnd, byte[] pixels, int w, int h, int left, int top, bool show)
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
                CrashLog.Write($"board: UpdateLayeredWindow failed (error {Marshal.GetLastWin32Error()}, {w}x{h} at {left},{top})", null);
            }
            SelectObject(memDc, old);
            DeleteObject(hBmp);
            HudWin32.SetWindowPos(hwnd, HudWin32.HWND_TOPMOST, left, top, w, h, HudWin32.SWP_NOACTIVATE | (show ? HudWin32.SWP_SHOWWINDOW : 0));
        }
        DeleteDC(memDc);
        ReleaseDC(0, screenDc);
    }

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
    public static extern nint CreateWindowEx(uint ex, string cls, string name, uint style, int x, int y, int w, int h, nint parent, nint menu, nint inst, nint param);
    [DllImport("user32.dll")] public static extern bool DestroyWindow(nint h);
    [DllImport("user32.dll")] public static extern bool ShowWindow(nint h, int cmd);
    [DllImport("user32.dll")] public static extern nint DefWindowProc(nint h, uint m, nint w, nint l);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern nint GetModuleHandle(string? name);
    [DllImport("user32.dll")] static extern nint GetDC(nint h);
    [DllImport("user32.dll")] static extern int ReleaseDC(nint h, nint dc);
    [DllImport("user32.dll", SetLastError = true)]
    static extern bool UpdateLayeredWindow(nint h, nint dst, ref HudWin32.POINT pDst, ref SIZE size, nint src, ref HudWin32.POINT pSrc, uint key, ref BLENDFUNCTION blend, uint flags);
    [DllImport("gdi32.dll")] static extern nint CreateCompatibleDC(nint dc);
    [DllImport("gdi32.dll")] static extern bool DeleteDC(nint dc);
    [DllImport("gdi32.dll")] static extern nint SelectObject(nint dc, nint h);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(nint h);
    [DllImport("gdi32.dll")] static extern nint CreateDIBSection(nint dc, ref BITMAPINFOHEADER bmi, uint usage, out nint bits, nint section, uint offset);
}
