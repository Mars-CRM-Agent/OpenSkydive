using System.Numerics;
using System.Runtime.InteropServices;

namespace OpenSkydive.CommandBar;

public sealed partial class HudWindow
{
    Vector2 hostPixels;
    int hostInset;
    (int Left, int Width, int Height)? inputRegion;

    // Placement, flight and the result card use the visible panel. Keep a full-size surface
    // behind it: moving an HWND before XAML presents its new layout clips one end of the bar
    // and shifts the previous desktop frame under the glass.
    void ApplyHostFrame(int panelWidth, int panelHeight, uint dpi)
    {
        var (width, height) = PixelSize(dpi, Model.Expanded, host: true);
        hostInset = (width - panelWidth) / 2;
        hostPixels = new Vector2(width, height);
        var x = placedX - hostInset;
        var size = window.AppWindow.Size;
        var pos = window.AppWindow.Position;
        if (width != size.Width || height != size.Height || (!flight.IsFlying && (x != pos.X || placedY != pos.Y)))
        {
            HudWin32.SetWindowPos(hwnd, HudWin32.FloatLayer, x, placedY, width, height,
                HudWin32.SWP_NOACTIVATE | (flight.IsFlying ? HudWin32.SWP_NOMOVE : 0));
            if (!flight.IsFlying && (x != pos.X || placedY != pos.Y)) backdrop.Follow(force: true);
        }

        // LiquidLayer already clips the window to its glass. With plain blur, leave the
        // reserved margins outside the input region so clicks still reach other apps.
        if (LiquidGlass.Enabled || inputRegion == (hostInset, panelWidth, panelHeight)) return;
        var region = CreateRectRgn(hostInset, 0, hostInset + panelWidth, panelHeight);
        if (region == 0) return;
        if (SetWindowRgn(hwnd, region, false) != 0) inputRegion = (hostInset, panelWidth, panelHeight);
        else DeleteObject(region);
    }

    [DllImport("gdi32.dll")] static extern nint CreateRectRgn(int left, int top, int right, int bottom);
    [DllImport("user32.dll")] static extern int SetWindowRgn(nint hwnd, nint region, bool redraw);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(nint obj);
}
