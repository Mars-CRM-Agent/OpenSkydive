using System.Runtime.InteropServices;
using Windows.Foundation;

namespace OpenSkydive.CommandBar;

internal sealed partial class RunBadge
{
    [DllImport("gdi32.dll")] static extern nint CreateRoundRectRgn(int l, int t, int r, int b, int w, int h);
    [DllImport("gdi32.dll")] static extern int CombineRgn(nint dest, nint a, nint b, int mode);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(nint handle);
    [DllImport("user32.dll")] static extern int SetWindowRgn(nint hwnd, nint region, bool redraw);

    (double Scale, double Width) regionKey;

    // Keep the transparent corners click-through. Only changes to layout can change the hit region.
    void ClipInput(double px)
    {
        if (regionKey == (px, capsuleHost.ActualWidth)) return;
        var center = BaseWidth / 2;
        var cy = Top + MarkSize / 2;
        var half = MarkSize / 2 + 2;
        var capsule = capsuleHost.TransformToVisual(scaleHost).TransformBounds(
            new Rect(0, 0, capsuleHost.ActualWidth, capsuleHost.ActualHeight));
        var raster = px / scale;
        int d = (int)Math.Ceiling(2 * half * px), h = (int)Math.Ceiling(capsule.Height * raster);
        var region = CreateRoundRectRgn((int)((center - half) * px), (int)((cy - half) * px),
            (int)Math.Ceiling((center + half) * px) + 1, (int)Math.Ceiling((cy + half) * px) + 1, d, d);
        var pill = CreateRoundRectRgn((int)(capsule.Left * raster) - 1, (int)(capsule.Top * raster) - 1,
            (int)Math.Ceiling(capsule.Right * raster) + 2, (int)Math.Ceiling(capsule.Bottom * raster) + 2, h, h);
        const int Union = 2;
        if (region != 0 && pill != 0 && CombineRgn(region, region, pill, Union) != 0 && SetWindowRgn(hwnd, region, true) != 0)
            regionKey = (px, capsuleHost.ActualWidth);
        else if (region != 0) DeleteObject(region);
        if (pill != 0) DeleteObject(pill);
    }
}
