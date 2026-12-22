using System.Numerics;
using System.Runtime.InteropServices;
using Microsoft.UI.Composition;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Hosting;
using Windows.Foundation;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The desktop under one window's liquid glass. The glass brushes refract what XAML draws behind them, so in liquid
/// mode the window paints its own backdrop: <see cref="DesktopFeed"/>'s copy of the desktop fills the bottom of the
/// content, and the window's region is cut to the glass shapes grown by <see cref="Reach"/> in place of the clear
/// system backdrop and DWM frame. The cut runs through desktop-copy pixels, so its hard edge never shows.
/// Until the first desktop frame of a show is on the surface the region is empty: the window shows nothing rather
/// than glass over an empty or stale copy (a dark box, or the desktop from where the window was last time).
/// </summary>
sealed class LiquidLayer
{
    /// <summary>How far past each shape the window reaches (DIP): the bezel samples outside, the drop shadow shows, and gaps stay clickable.</summary>
    const float Reach = 28;

    [DllImport("gdi32.dll")] static extern nint CreateRoundRectRgn(int l, int t, int r, int b, int w, int h);
    [DllImport("gdi32.dll")] static extern nint CreateRectRgn(int l, int t, int r, int b);
    [DllImport("gdi32.dll")] static extern int CombineRgn(nint dst, nint a, nint b, int mode);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(nint obj);
    [DllImport("user32.dll")] static extern int SetWindowRgn(nint hwnd, nint rgn, bool redraw);
    [StructLayout(LayoutKind.Sequential)] struct MARGINS { public int L, R, T, B; }
    [DllImport("dwmapi.dll")] static extern int DwmExtendFrameIntoClientArea(nint hwnd, ref MARGINS m);

    readonly nint hwnd;
    readonly UIElement content;
    readonly DesktopFeed.Target target;
    readonly SpriteVisual sprite;
    readonly CompositionSurfaceBrush feed;
    readonly Canvas host = new() { IsHitTestVisible = false };
    string regionKey = "";
    IReadOnlyList<(Rect Rect, float Radius)> lastShapes = [];
    double lastScale = 1, feedScale = 1;

    public LiquidLayer(Window window, nint hwnd)
    {
        this.hwnd = hwnd;
        content = (UIElement)window.Content;
        var grid = new Grid();
        window.Content = grid;
        grid.Children.Add(host);
        grid.Children.Add(content);
        window.SystemBackdrop = null;
        // The window is opaque now (it shows the desktop copy); the region does the shaping the clear frame did.
        var none = new MARGINS();
        DwmExtendFrameIntoClientArea(hwnd, ref none);

        var compositor = ElementCompositionPreview.GetElementVisual(host).Compositor;
        target = DesktopFeed.Subscribe(hwnd, compositor, window.DispatcherQueue);
        feed = compositor.CreateSurfaceBrush(target.Surface);
        // Pixel for pixel from the top-left: a frame from before a resize (a menu opening grows the window by 540 DIP)
        // must not be stretched over the new size until the next frame arrives.
        feed.Stretch = CompositionStretch.None;
        feed.HorizontalAlignmentRatio = 0;
        feed.VerticalAlignmentRatio = 0;
        sprite = compositor.CreateSpriteVisual();
        sprite.Brush = feed;
        sprite.RelativeSizeAdjustment = Vector2.One;
        ElementCompositionPreview.SetElementChildVisual(host, sprite);
        target.FirstFrame = () => SetShapes(lastShapes, lastScale);
        // Hidden: cut the region now, so the next show starts empty and not with the old shapes over a cleared copy.
        target.Stopped = () => SetShapes(lastShapes, lastScale);
        // Nothing shows before the first show has its first frame.
        regionKey = "waiting";
        SetWindowRgn(hwnd, CreateRectRgn(0, 0, 0, 0), false);
    }

    /// <summary>Moves the desktop copy with the window in the same frame (a flight step).</summary>
    public void Follow(bool force = false) => DesktopFeed.Follow(target, force);

    /// <summary>Stops the desktop copy immediately when the window hides instead of waiting for the 250 ms poll.</summary>
    public void OnHidden() => DesktopFeed.Reconcile();

    /// <summary>Tears down the opaque desktop-copy layer and restores the transparent DWM frame and blur backdrop.</summary>
    public void Revert(Window window, Microsoft.UI.Xaml.Media.SystemBackdrop fallbackBackdrop)
    {
        target.FirstFrame = null;
        target.Stopped = null;
        DesktopFeed.Unsubscribe(target);
        SetWindowRgn(hwnd, 0, true);
        var full = new MARGINS { L = -1, R = -1, T = -1, B = -1 };
        DwmExtendFrameIntoClientArea(hwnd, ref full);
        if (window.Content is Grid g)
        {
            g.Children.Remove(content);
            g.Children.Remove(host);
        }
        window.Content = content;
        window.SystemBackdrop = fallbackBackdrop;
    }

    /// <summary>
    /// Undoes the display scale for the desktop copy: the surface holds physical pixels, and XAML multiplies everything in
    /// its tree by the raster scale, so unscaled the copy would be enlarged and shifted at any scale above 100 %.
    /// </summary>
    void ScaleFeed(double rasterScale)
    {
        if (rasterScale <= 0 || rasterScale == feedScale) return;
        feedScale = rasterScale;
        feed.Scale = new Vector2((float)(1 / rasterScale));
        LiquidGlass.Trace($"desktop copy scale 1/{rasterScale}");
    }

    /// <summary>Cuts the window to these rounded rectangles (window pixels), grown by the reach.</summary>
    public void SetShapes(IReadOnlyList<(Rect Rect, float Radius)> shapes, double rasterScale)
    {
        ScaleFeed(rasterScale);
        if (target.Frames == 0) DesktopFeed.Reconcile(); // a window that just showed starts its backdrop at once
        lastShapes = shapes;
        lastScale = rasterScale;
        var reach = (int)Math.Round(Reach * Math.Max(rasterScale, 0.5));
        var ready = target.Frames > 0;
        var key = ready ? string.Join(";", shapes.Select(s => $"{s.Rect.X},{s.Rect.Y},{s.Rect.Width},{s.Rect.Height},{s.Radius}")) : "waiting";
        if (key == regionKey) return;
        regionKey = key;
        var region = CreateRectRgn(0, 0, 0, 0);
        foreach (var (r, radius) in ready ? shapes : [])
        {
            var d = (int)Math.Round(2 * (radius + reach));
            var part = CreateRoundRectRgn((int)r.X - reach, (int)r.Y - reach, (int)(r.X + r.Width) + reach + 1, (int)(r.Y + r.Height) + reach + 1, d, d);
            CombineRgn(region, region, part, 2); // RGN_OR
            DeleteObject(part);
        }
        // The system owns the region after this call; an empty list leaves the window with nothing to show.
        // redraw: false avoids synchronous GDI repaints on every flight frame; DWM composites the clip immediately.
        SetWindowRgn(hwnd, region, false);
        LiquidGlass.Trace(ready ? $"region shapes={shapes.Count} reach={reach}" : "region empty until the first frame");
    }
}
