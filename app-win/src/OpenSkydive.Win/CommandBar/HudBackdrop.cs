using System.Numerics;
using System.Runtime.InteropServices;
using Microsoft.Graphics.Canvas.Effects;
using Microsoft.UI.Composition;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Media;
using Windows.Foundation;
using WinComp = Windows.UI.Composition;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The command bar window's system backdrop: the desktop behind the window, blurred and saturated like the macOS
/// liquid glass the bar is drawn on, shown only inside the bar's glass shapes (capsule, pills, cards, discs) and
/// transparent everywhere else. XAML's own backdrop brush sees only the window's content, which is empty behind a
/// floating bar, so this runs on the system compositor, whose host backdrop brush samples what DWM draws behind
/// the window. <see cref="SetShapes"/> takes the shapes in window pixels; <see cref="HudGlass"/> collects them.
/// </summary>
sealed class HudBackdrop : SystemBackdrop
{
    [StructLayout(LayoutKind.Sequential)]
    struct DispatcherQueueOptions { public int dwSize, threadType, apartmentType; }

    [DllImport("CoreMessaging.dll")]
    static extern int CreateDispatcherQueueController(DispatcherQueueOptions options, out nint controller);

    /// <summary>Blur on top of DWM's host backdrop and saturation, as the Mars composer glass (16 DIP, 1.5x).</summary>
    const float Blur = 16f, Saturation = 1.5f;

    static nint dispatcherQueueController;
    WinComp.Compositor? compositor;
    WinComp.CompositionEffectFactory? factory;
    WinComp.CompositionEffectBrush? glass;
    WinComp.CompositionMaskBrush? masked;
    WinComp.ShapeVisual? maskShapes;
    WinComp.CompositionVisualSurface? maskSurface;
    WinComp.CompositionSurfaceBrush? maskBrush;
    WinComp.CompositionColorBrush? maskFill;
    ICompositionSupportsSystemBackdrop? target;
    IReadOnlyList<(Rect Rect, float Radius)> shapes = [];
    Vector2 size;
    LiquidLayer? liquid;

    /// <summary>Raised when a liquid-glass drag that moved the window ends.</summary>
    public event Action? DragEnded;

    /// <summary>
    /// Switches this window to refractive liquid glass when <see cref="LiquidGlass.Enabled"/>: the window drops
    /// this backdrop and its glass refracts a live copy of the desktop (<see cref="LiquidLayer"/>). Call after the
    /// window has its content.
    /// </summary>
    public void UseLiquid(Window window, nint hwnd)
    {
        if (!LiquidGlass.Enabled) return;
        liquid = new LiquidLayer(window, hwnd);
        liquid.DragEnded += () => DragEnded?.Invoke();
        liquid.DragLook = DragTint;
        var queue = window.DispatcherQueue;
        void OnDisabled()
        {
            LiquidGlass.Disabled -= OnDisabled;
            queue.TryEnqueue(() =>
            {
                if (liquid is null) return;
                var old = liquid;
                liquid = null;
                old.Revert(window, this);
                // The plain blur carries its own XAML tint: drop the drag tint so it is not applied twice.
                try { glass?.Properties.InsertColor("tint.Color", Windows.UI.Color.FromArgb(0, 0, 0, 0)); } catch { }
                HudGlass.RefreshFallback();
                Rebuild();
            });
        }
        LiquidGlass.Disabled += OnDisabled;
    }

    protected override void OnTargetConnected(ICompositionSupportsSystemBackdrop connectedTarget, XamlRoot xamlRoot)
    {
        if (Windows.System.DispatcherQueue.GetForCurrentThread() is null && dispatcherQueueController == 0)
        {
            var opts = new DispatcherQueueOptions { dwSize = Marshal.SizeOf<DispatcherQueueOptions>(), threadType = 2, apartmentType = 2 };
            CreateDispatcherQueueController(opts, out dispatcherQueueController);
        }
        compositor ??= new WinComp.Compositor();
        target = connectedTarget;
        try
        {
            var blurred = new GaussianBlurEffect
            {
                Source = new WinComp.CompositionEffectSourceParameter("backdrop"),
                BlurAmount = Blur, BorderMode = EffectBorderMode.Hard, Optimization = EffectOptimization.Balanced,
            };
            var saturated = new ColorMatrixEffect { Source = blurred, ColorMatrix = OpenSkydive.Design.Glass.GlassBrushes.Saturate(Saturation), ClampOutput = true };
            // The bar's tint over the blur. Liquid glass shows this backdrop only while a drag hides the desktop copy;
            // each drag sets it to the glass's current tint (<see cref="DragTint"/>), transparent until then.
            var tint = new ColorSourceEffect { Name = "tint", Color = Windows.UI.Color.FromArgb(0, 0, 0, 0) };
            var tinted = new CompositeEffect { Mode = Microsoft.Graphics.Canvas.CanvasComposite.SourceOver, Sources = { saturated, tint } };
            factory = compositor.CreateEffectFactory(tinted, ["tint.Color"]);
            glass = factory.CreateBrush();
            glass.SetSourceParameter("backdrop", compositor.CreateHostBackdropBrush());

            maskShapes = compositor.CreateShapeVisual();
            maskFill = compositor.CreateColorBrush(Windows.UI.Color.FromArgb(255, 0, 0, 0));
            maskSurface = compositor.CreateVisualSurface();
            maskSurface.SourceVisual = maskShapes;
            maskBrush = compositor.CreateSurfaceBrush(maskSurface);
            maskBrush.Stretch = WinComp.CompositionStretch.None;
            maskBrush.HorizontalAlignmentRatio = 0;
            maskBrush.VerticalAlignmentRatio = 0;
            masked = compositor.CreateMaskBrush();
            masked.Source = glass;
            masked.Mask = maskBrush;
            Rebuild();
            connectedTarget.SystemBackdrop = masked;
        }
        catch
        {
            // No host backdrop (transparency effects off, remote session): fall back to a clear window; the
            // shapes keep their own tinted fill.
            connectedTarget.SystemBackdrop = compositor.CreateColorBrush(Windows.UI.Color.FromArgb(0, 0, 0, 0));
        }
    }

    protected override void OnTargetDisconnected(ICompositionSupportsSystemBackdrop disconnectedTarget)
    {
        disconnectedTarget.SystemBackdrop = null;
        target = null;
        masked?.Dispose(); masked = null;
        glass?.Dispose(); glass = null;
        factory?.Dispose(); factory = null;
        maskBrush?.Dispose(); maskBrush = null;
        maskSurface?.Dispose(); maskSurface = null;
        maskShapes?.Dispose(); maskShapes = null;
        maskFill?.Dispose(); maskFill = null;
    }

    /// <summary>
    /// Darkens the live blur as much as the liquid glass is tinted now, legibility lift over a light desktop included
    /// (<see cref="GlassLegibility.BlobTint"/>), so the drag look keeps the glass's lightness and the white text stays
    /// readable. The XAML fill that was meant to tint it never showed: during a drag over a white desktop the capsule
    /// read 248-255 against 84 at rest, and over a dark one it was lighter than the desktop (ROG run b12).
    /// </summary>
    void DragTint()
    {
        try { glass?.Properties.InsertColor("tint.Color", GlassLegibility.BlobTint); }
        catch (Exception ex) { LiquidGlass.Trace($"drag tint not set: {ex.Message}"); }
    }

    /// <summary>In liquid mode, moves the desktop copy with the window now (call right after moving it).</summary>
    public void Follow(bool force = false) => liquid?.Follow(force);

    /// <summary>In liquid mode, starts the desktop capture; call after every show.</summary>
    public void OnShown() => liquid?.OnShown();

    /// <summary>In liquid mode, stops the desktop capture as soon as the window hides.</summary>
    public void OnHidden() => liquid?.OnHidden();

    /// <summary>
    /// One step of a flight to or from the tray icon: shows the live blur while <paramref name="flying"/>, faded with the
    /// bar (<paramref name="opacity"/>), since the backdrop lies outside the XAML content that fades.
    /// </summary>
    public void SetFlight(bool flying, double opacity)
    {
        liquid?.SetFlight(flying);
        if (maskFill is not null)
            maskFill.Color = Windows.UI.Color.FromArgb((byte)Math.Round(255 * opacity), 255, 255, 255);
    }

    /// <summary>
    /// Starts a liquid-glass drag (<see cref="GlassDrag"/>), which moves the window itself from the press and reports its
    /// end through <see cref="DragEnded"/>; false when this window has no liquid glass, and the caller moves it instead.
    /// </summary>
    /// <param name="press">Where the press happened, in DIPs from the window's content origin.</param>
    public bool BeginGlassDrag(Windows.Foundation.Point press, double rasterScale) => liquid?.BeginDrag(press, rasterScale) == true;

    /// <summary>Shows the blurred desktop inside these rounded rectangles (window pixels) of a window of this size.</summary>
    public void SetShapes(IReadOnlyList<(Rect Rect, float Radius)> next, Vector2 windowPixels, double rasterScale = 1)
    {
        if (liquid is not null && !liquid.UsingBlur)
        {
            // A resize (a menu opening) moves the desktop copy at once instead of on the next tick.
            if (windowPixels != size) liquid.Follow(force: true);
            liquid.SetShapes(next, rasterScale);
        }
        else liquid?.RememberShapes(next, rasterScale);
        if (windowPixels == size && next.SequenceEqual(shapes)) return;
        shapes = next;
        size = windowPixels;
        // In liquid mode too: the mask under the desktop copy stays current, so a drag shows it with no rebuild.
        Rebuild();
    }

    internal void Rebuild()
    {
        if (compositor is null || maskShapes is null || maskSurface is null || maskFill is null) return;
        var visuals = maskShapes.Shapes;
        while (visuals.Count > shapes.Count) visuals.RemoveAt(visuals.Count - 1);
        maskShapes.Size = size;
        maskSurface.SourceSize = size;
        for (var i = 0; i < shapes.Count; i++)
        {
            var (rect, radius) = shapes[i];
            if (i == visuals.Count)
            {
                var next = compositor.CreateSpriteShape(compositor.CreateRoundedRectangleGeometry());
                next.FillBrush = maskFill;
                visuals.Add(next);
            }
            var geometry = (WinComp.CompositionRoundedRectangleGeometry)((WinComp.CompositionSpriteShape)visuals[i]).Geometry;
            geometry.Offset = new Vector2((float)rect.X, (float)rect.Y);
            geometry.Size = new Vector2((float)rect.Width, (float)rect.Height);
            geometry.CornerRadius = new Vector2(radius);
        }
    }
}
