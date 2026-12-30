using System.Numerics;
using System.Runtime.InteropServices;
using Microsoft.UI.Composition;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Hosting;
using Windows.Foundation;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The desktop under one window's liquid glass: paints <see cref="DesktopFeed"/>'s desktop copy under XAML and cuts
/// the window to the glass shapes grown by <see cref="Reach"/>. The window's blur backdrop stays attached under the
/// copy, masked to the glass shapes, so a drag (<see cref="GlassDrag"/>) only has to hide the copy to show live glass.
/// After a drag the copy comes back once a fresh frame from the new place has arrived.
/// </summary>
sealed partial class LiquidLayer
{
    /// <summary>Native window margin for shadows and clickable gaps. Never paint the desktop copy in this margin.</summary>
    const float Reach = 28;

    [DllImport("gdi32.dll")] static extern nint CreateRoundRectRgn(int l, int t, int r, int b, int w, int h);
    [DllImport("gdi32.dll")] static extern nint CreateRectRgn(int l, int t, int r, int b);
    [DllImport("gdi32.dll")] static extern int CombineRgn(nint dst, nint a, nint b, int mode);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(nint obj);
    [DllImport("user32.dll")] static extern int SetWindowRgn(nint hwnd, nint rgn, bool redraw);
    [StructLayout(LayoutKind.Sequential)] struct MARGINS { public int L, R, T, B; }
    [DllImport("dwmapi.dll")] static extern int DwmExtendFrameIntoClientArea(nint hwnd, ref MARGINS m);

    readonly Window window;
    readonly nint hwnd;
    readonly UIElement content;
    readonly DesktopFeed.Target target;
    readonly SpriteVisual sprite;
    readonly CompositionSurfaceBrush feed;
    readonly Canvas host = new() { IsHitTestVisible = false };
    readonly GlassDrag drag;
    string regionKey = "";
    public bool MenuMoving { get; set; }
    bool menuRegion;
    IReadOnlyList<(Rect Rect, float Radius)> lastShapes = [];
    double lastScale = 1, feedScale = 1;
    bool dragging, resuming, reverted, stale;

    /// <summary>Raised when a drag that moved the window ends.</summary>
    public event Action? DragEnded;
    /// <summary>Called on each press, before the drag look is on screen: tints the live blur (<see cref="HudBackdrop"/>).</summary>
    public Action? DragLook;
    /// <summary>True from a drag's press until the glass is back on a fresh copy: shapes go to the blur mask then.</summary>
    public bool UsingBlur => dragging || resuming || flying;

    public LiquidLayer(Window window, nint hwnd)
    {
        this.window = window;
        this.hwnd = hwnd;
        content = (UIElement)window.Content;
        var grid = new Grid();
        window.Content = grid;
        grid.Children.Add(host);
        grid.Children.Add(content);
        // The system backdrop stays: its blur, masked to the glass shapes, sits under the opaque copy and shows only
        // while a drag hides the copy. The clear frame lets it through; the region does the shaping.
        var full = new MARGINS { L = -1, R = -1, T = -1, B = -1 };
        DwmExtendFrameIntoClientArea(hwnd, ref full);

        var compositor = ElementCompositionPreview.GetElementVisual(host).Compositor;
        target = DesktopFeed.Subscribe(hwnd, compositor, window.DispatcherQueue);
        feed = compositor.CreateSurfaceBrush(target.Surface);
        // Pixel for pixel from the top-left: a frame from before a resize (a menu opening grows the window by 540 DIP)
        // must not be stretched over the new size until the next frame arrives.
        feed.Stretch = CompositionStretch.None;
        feed.HorizontalAlignmentRatio = 0;
        feed.VerticalAlignmentRatio = 0;
        sprite = compositor.CreateSpriteVisual();
        capsule = compositor.CreateRoundedRectangleGeometry();
        group = compositor.CreatePathGeometry();
        sprite.Clip = desktopClip = compositor.CreateGeometricClip(capsule);
        sprite.Brush = feed;
        sprite.RelativeSizeAdjustment = Vector2.One;
        ElementCompositionPreview.SetElementChildVisual(host, sprite);
        target.FirstFrame = OnFirstFrame;
        // Hidden: cut the region now, so the next show starts empty and not with the old shapes over a cleared copy.
        target.Stopped = () => { if (!UsingBlur && !reverted) SetShapes(lastShapes, lastScale); };
        // Nothing shows before the first show has its first frame.
        regionKey = "waiting";
        SetWindowRgn(hwnd, CreateRectRgn(0, 0, 0, 0), false);

        drag = new GlassDrag(hwnd, compositor, EnterDragLook, OnDragMoved, ExitDragLook);
    }

    /// <summary>Starts a mouse drag of the window (call on a left-button press); see <see cref="GlassDrag"/>.</summary>
    public bool BeginDrag(Windows.Foundation.Point press, double rasterScale) { if (reverted) return false; drag.Begin(press, rasterScale); return true; }

    /// <summary>
    /// On the press: hides the desktop copy and the refractive fills, so the live blur under them (always attached,
    /// masked to the glass shapes) shows. Only composition and brush changes: the region, frame and backdrop stay as
    /// they are, so the switch is on screen within a frame or two and nothing outside the glass changes.
    /// </summary>
    void EnterDragLook()
    {
        if (reverted) return;
        using (PressTiming.Span("ui: drag tint")) DragLook?.Invoke();
        var wasBlur = UsingBlur;
        dragging = true;
        resuming = false;
        if (wasBlur) return; // pressed again before the glass came back: the copy is already hidden
        sprite.IsVisible = false;
        using (PressTiming.Span("ui: suspend glass fills")) HudGlass.SetSuspended(content, true);
        LiquidGlass.Trace("drag start: desktop copy hidden, live blur showing");
    }

    /// <summary>The window has moved: the copy is stale from here on, so stop capturing until the drag ends.</summary>
    void OnDragMoved()
    {
        if (reverted) return;
        stale = true;
        target.Paused = true;
        // Off the move path: tearing the capture down takes tens of ms.
        window.DispatcherQueue.TryEnqueue(Microsoft.UI.Dispatching.DispatcherQueuePriority.Low, () =>
        {
            if (dragging && !reverted) target.Source?.SetActive(false);
        });
    }

    void ExitDragLook(bool moved)
    {
        if (!dragging) return;
        dragging = false;
        if (reverted) return;
        if (!stale)
        {
            // A click: the copy is still from this place and still current, so the glass comes back at once.
            RestoreLook();
            LiquidGlass.Trace("drag end without a move: restored liquid glass");
            return;
        }
        resuming = true;
        target.Paused = false;
        ScaleFeed(lastScale);
        // Restart even if the deferred stop has not run yet: only a frame taken after the move may come back. The start
        // waits for a later dispatcher turn: a capture stopped and started again in one call delivered no frame, and the
        // 1 s watchdog then turned liquid glass off for the session (ROG run b5, a 50 ms flick).
        var source = target.Source;
        source?.SetActive(false);
        window.DispatcherQueue.TryEnqueue(Microsoft.UI.Dispatching.DispatcherQueuePriority.Low, () =>
        {
            if (!dragging && resuming && !reverted && target.Source == source) source?.SetActive(true, afterMove: true);
        });
        LiquidGlass.Trace("drag end: waiting for fresh desktop frame");
        if (moved) DragEnded?.Invoke();
    }

    void RestoreLook()
    {
        resuming = false;
        ScaleFeed(lastScale);
        HudGlass.SetSuspended(content, false, lastScale);
        sprite.IsVisible = true;
    }

    void OnFirstFrame()
    {
        SummonTiming.Mark("first-frame");
        if (reverted || dragging || flying || target.Paused || target.Frames == 0) return;
        sprite.IsVisible = true;
        if (resuming)
        {
            stale = false;
            RestoreLook();
            LiquidGlass.Trace("drag end: restored liquid glass");
        }
        SetShapes(lastShapes, lastScale);
    }

    public void RememberShapes(IReadOnlyList<(Rect Rect, float Radius)> shapes, double rasterScale) { lastShapes = shapes; lastScale = rasterScale; }
    public void Follow(bool force = false) { if (!UsingBlur) DesktopFeed.Follow(target, force); }

    public void OnShown()
    {
        if (reverted) return;
        target.Source?.Shown();
        target.Paused = flying || dragging;
        DesktopFeed.RequestReconcile();
    }

    /// <summary>Keep suspended brushes asleep until the next show has a fresh desktop.</summary>
    public void OnHidden()
    {
        drag.Cancel();
        stale = false;
        resuming = UsingBlur;
        flying = dragging = false;
        sprite.IsVisible = false;
        target.Paused = true;
        target.Source?.SetActive(false);
        target.Source?.Hidden();
        DesktopFeed.RequestReconcile();
    }

    /// <summary>Tears down the opaque desktop-copy layer and restores the transparent DWM frame and blur backdrop.</summary>
    public void Revert(Window window, Microsoft.UI.Xaml.Media.SystemBackdrop fallbackBackdrop)
    {
        reverted = true;
        drag.Cancel();
        dragging = false;
        resuming = false;
        target.Paused = false;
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
        if (target.Frames == 0) DesktopFeed.RequestReconcile(); // defer past XAML's LayoutUpdated/Rendering tick
        lastShapes = shapes;
        lastScale = rasterScale;
        var reach = (int)Math.Round(Reach * Math.Max(rasterScale, 0.5));
        var ready = target.Frames > 0;
        var key = ready ? rasterScale + ":" + string.Join(";", shapes.Select(s => $"{s.Rect.X},{s.Rect.Y},{s.Rect.Width},{s.Rect.Height},{s.Radius}")) : "waiting";
        // GDI applies a smaller window region before XAML presents the smaller card.
        // Leave the desktop clipped to the live outline, but defer shrinking the HWND until rest.
        if (menuRegion != MenuMoving) regionKey = "";
        if (key == regionKey) return;
        regionKey = key;
        if (ready && shapes.Count > 0) ClipDesktop(shapes, rasterScale);
        if (ready && MenuMoving)
        {
            if (!menuRegion) SetWindowRgn(hwnd, 0, false);
            menuRegion = true;
            return;
        }
        menuRegion = false;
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
        if (ready) SummonTiming.Mark("region");
        LiquidGlass.Trace(ready ? $"region shapes={shapes.Count} reach={reach}" : "region empty until the first frame");
    }
}
