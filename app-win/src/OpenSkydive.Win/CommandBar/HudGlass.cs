using System.Runtime.CompilerServices;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Shapes;
using OpenSkydive.Design.Glass;
using Windows.Foundation;
using Windows.UI;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The command bar's dark liquid glass, after macOS <c>darkGlass</c> (Glass.swift: white 0.16 at 0.78 over the
/// live blurred backdrop) and the Mars composer's dark rim: every glass shape in the bar (capsule, status pills,
/// task rows, output and Agent cards, gear and close discs) gets the tint and rim here and is registered, so
/// <see cref="HudBackdrop"/> shows the blurred desktop exactly inside it.
/// </summary>
static class HudGlass
{
    /// <summary>
    /// macOS tint over the glass: white 0.16 at 0.78 opacity; solid when transparency effects are off or a high-contrast
    /// theme is on (<see cref="GlassPolicy.Opaque"/>), where no backdrop shows through.
    /// </summary>
    public static Color Tint => GlassPolicy.Opaque ? Color.FromArgb(255, 41, 41, 41) : Color.FromArgb(199, 41, 41, 41);

    static readonly List<(WeakReference<FrameworkElement> Element, double Radius, bool Reading)> registered = [];
    static readonly List<WeakReference<GlassSurface>> surfaces = [];
    static readonly ConditionalWeakTable<FrameworkElement, Brush> suspendedBrushes = new();

    public static Brush TintBrush() => new SolidColorBrush(Tint);

    /// <summary>
    /// What a glass shape shows while it is dragged: nothing of its own, so the live blur under it shows, tinted by
    /// <see cref="HudBackdrop"/> to the glass's current tint. Clear, not null, so the shape still takes the press.
    /// </summary>
    static Brush DragFill() => new SolidColorBrush(Color.FromArgb(0, 41, 41, 41));

    /// <summary>The glass fill of a shape of this corner radius: refractive liquid glass, or the plain tint over the blur.</summary>
    static Brush Fill(FrameworkElement element, double radius, bool bare, bool reading)
    {
        if (!LiquidGlass.Enabled) return bare ? new SolidColorBrush(Color.FromArgb(0, 0, 0, 0)) : TintBrush();
        var brush = bare ? LiquidGlass.Frost(radius) : LiquidGlass.Dark(radius, reading);
        LiquidGlass.Bind(element, brush);
        if (!bare && brush is WinUI.Composition.Hlsl.LiquidGlassBrush glass) GlassLight.Track(element, glass);
        return brush;
    }

    /// <summary>
    /// The XAML rim, unless liquid glass draws its own (<see cref="LiquidGlassLook.XamlRim"/>). The stand-in is one shared
    /// brush, so a rim left out for the shader is told apart from a bare one and comes back whenever the shader's fill is
    /// not showing (a drag's live blur, a fallback to blur).
    /// </summary>
    static Brush Rim() => LiquidGlass.Enabled && !LiquidGlassLook.XamlRim ? ShaderRim : RimBrush();

    static readonly Brush ShaderRim = new SolidColorBrush(Color.FromArgb(0, 0, 0, 0));

    /// <summary>Shows the XAML rim on a shape whose rim was left to the shader (<paramref name="show"/>), or leaves it out again.</summary>
    static void ShowRim(FrameworkElement el, bool show)
    {
        var current = el switch { Grid g => g.BorderBrush, StackPanel s => s.BorderBrush, Ellipse e => e.Stroke, _ => null };
        Brush next;
        if (show && ReferenceEquals(current, ShaderRim)) { next = RimBrush(); shownRims.AddOrUpdate(el, next); }
        else if (!show && shownRims.TryGetValue(el, out var mine) && ReferenceEquals(current, mine)) { next = ShaderRim; shownRims.Remove(el); }
        else return;
        if (el is Grid grid) grid.BorderBrush = next;
        else if (el is StackPanel stack) stack.BorderBrush = next;
        else if (el is Ellipse disc) disc.Stroke = next;
    }

    static readonly ConditionalWeakTable<FrameworkElement, Brush> shownRims = new();

    /// <summary>Dark-glass rim: a 1 DIP edge, light at the top and fading down the sides (Mars composer DarkEdge).</summary>
    public static Brush RimBrush()
    {
        var rim = new LinearGradientBrush { StartPoint = new Point(0.5, 0), EndPoint = new Point(0.5, 1) };
        rim.GradientStops.Add(new GradientStop { Color = Color.FromArgb(64, 255, 255, 255), Offset = 0 });
        rim.GradientStops.Add(new GradientStop { Color = Color.FromArgb(26, 166, 166, 166), Offset = 0.35 });
        rim.GradientStops.Add(new GradientStop { Color = Color.FromArgb(26, 166, 166, 166), Offset = 0.65 });
        rim.GradientStops.Add(new GradientStop { Color = Color.FromArgb(43, 255, 255, 255), Offset = 1 });
        return rim;
    }

    /// <summary>
    /// Tints and rims a panel-shaped glass surface and registers it; <paramref name="reading"/> for a card of body text,
    /// which takes the denser reading tint.
    /// </summary>
    public static void Dress(Panel host, double radius, bool reading = false)
    {
        host.Background = Fill(host, radius, bare: false, reading);
        if (host is Grid grid) { grid.BorderBrush = Rim(); grid.BorderThickness = new Thickness(1); }
        else if (host is StackPanel stack) { stack.BorderBrush = Rim(); stack.BorderThickness = new Thickness(1); }
        Register(host, radius, reading);
    }

    /// <summary>
    /// Drops (or restores) a registered panel's own tint and rim while a <see cref="GlassBlob"/> draws it as part of
    /// one merged shape; the blurred backdrop stays registered.
    /// </summary>
    public static void SetBare(Panel host, bool bare)
    {
        var (radius, reading) = Of(host);
        host.Background = Fill(host, radius, bare, reading);
        var border = bare ? new SolidColorBrush(Color.FromArgb(0, 0, 0, 0)) : Rim();
        if (host is Grid grid) grid.BorderBrush = border;
        else if (host is StackPanel stack) stack.BorderBrush = border;
    }

    /// <summary>Tints and rims a disc (gear, close) and registers it.</summary>
    public static void Dress(Ellipse disc)
    {
        disc.Fill = Fill(disc, disc.Width / 2, bare: false, reading: false);
        disc.Stroke = Rim();
        disc.StrokeThickness = 1;
        Register(disc, disc.Width / 2);
    }

    static (double Radius, bool Reading) Of(FrameworkElement element)
    {
        foreach (var (weak, radius, reading) in registered)
            if (weak.TryGetTarget(out var el) && ReferenceEquals(el, element)) return (radius, reading);
        return (0, false);
    }

    /// <summary>Registers a glass shape whose look is drawn elsewhere (the capsule's GlassSurface).</summary>
    public static void Register(FrameworkElement element, double radius, bool reading = false)
    {
        registered.RemoveAll(r => !r.Element.TryGetTarget(out _));
        registered.Add((new WeakReference<FrameworkElement>(element), radius, reading));
    }

    /// <summary>Registers a <see cref="GlassSurface"/> whose refractive BodyBrush should suspend during window drag.</summary>
    public static void RegisterSurface(GlassSurface surface)
    {
        surfaces.RemoveAll(s => !s.TryGetTarget(out _));
        surfaces.Add(new WeakReference<GlassSurface>(surface));
    }

    /// <summary>
    /// Temporarily swaps refractive liquid-glass brushes under <paramref name="root"/> to the blur-backdrop fill while
    /// the window is being dragged, and restores the exact same brushes (with current raster scale) once settled.
    /// </summary>
    public static void SetSuspended(UIElement root, bool suspended, double rasterScale = 0)
    {
        var xamlRoot = root.XamlRoot;
        foreach (var (weak, _, _) in registered)
        {
            if (!weak.TryGetTarget(out var el) || (xamlRoot is not null && el.XamlRoot != xamlRoot)) continue;
            if (suspended)
            {
                if (el is Panel p && p.Background is WinUI.Composition.Hlsl.LiquidGlassBrush pb)
                { suspendedBrushes.AddOrUpdate(el, pb); p.Background = DragFill(); ShowRim(el, true); }
                else if (el is Ellipse e && e.Fill is WinUI.Composition.Hlsl.LiquidGlassBrush eb)
                { suspendedBrushes.AddOrUpdate(el, eb); e.Fill = DragFill(); ShowRim(el, true); }
            }
            else if (suspendedBrushes.TryGetValue(el, out var saved))
            {
                suspendedBrushes.Remove(el);
                if (!LiquidGlass.Enabled) continue;
                if (rasterScale > 0 && saved is WinUI.Composition.Hlsl.LiquidGlassBrush lg) lg.RasterizationScale = rasterScale;
                if (el is Panel p) p.Background = saved;
                else if (el is Ellipse e) e.Fill = saved;
                ShowRim(el, false);
            }
        }
        foreach (var weak in surfaces)
        {
            if (!weak.TryGetTarget(out var s) || (xamlRoot is not null && s.XamlRoot != xamlRoot)) continue;
            if (suspended)
            {
                if (s.BodyBrush is WinUI.Composition.Hlsl.LiquidGlassBrush sb)
                { suspendedBrushes.AddOrUpdate(s, sb); s.BodyBrush = DragFill(); }
            }
            else if (suspendedBrushes.TryGetValue(s, out var saved))
            {
                suspendedBrushes.Remove(s);
                if (!LiquidGlass.Enabled) continue;
                if (rasterScale > 0 && saved is WinUI.Composition.Hlsl.LiquidGlassBrush lg) lg.RasterizationScale = rasterScale;
                s.BodyBrush = saved;
            }
        }
    }

    /// <summary>Replaces live liquid-glass fills with the blur-backdrop tint after a runtime fallback.</summary>
    public static void RefreshFallback()
    {
        foreach (var (weak, _, _) in registered)
        {
            if (!weak.TryGetTarget(out var el)) continue;
            suspendedBrushes.Remove(el);
            if (el is Panel p && p.Background is WinUI.Composition.Hlsl.LiquidGlassBrush) p.Background = TintBrush();
            else if (el is Ellipse e && e.Fill is WinUI.Composition.Hlsl.LiquidGlassBrush) e.Fill = TintBrush();
            ShowRim(el, true);
        }
        foreach (var weak in surfaces)
            if (weak.TryGetTarget(out var s)) { suspendedBrushes.Remove(s); s.BodyBrush = null; }
    }

    /// <summary>The registered shapes that are on screen under <paramref name="root"/>, in window pixels.</summary>
    public static List<(Rect Rect, float Radius)> Shapes(UIElement root, double rasterScale)
    {
        var list = new List<(Rect, float)>();
        foreach (var (weak, radius, _) in registered)
        {
            if (!weak.TryGetTarget(out var el) || el.ActualWidth <= 0 || el.ActualHeight <= 0 || !IsShown(el, root)) continue;
            Rect bounds;
            try { bounds = el.TransformToVisual(root).TransformBounds(new Rect(0, 0, el.ActualWidth, el.ActualHeight)); }
            catch (ArgumentException) { continue; }
            var scale = bounds.Width / el.ActualWidth * rasterScale;
            var px = new Rect(Math.Round(bounds.X * rasterScale), Math.Round(bounds.Y * rasterScale),
                Math.Round(bounds.Width * rasterScale), Math.Round(bounds.Height * rasterScale));
            var r = (float)Math.Min(radius * scale, Math.Min(px.Width, px.Height) / 2);
            list.Add((px, r));
        }
        return list;
    }

    static bool IsShown(FrameworkElement el, UIElement root)
    {
        DependencyObject? node = el;
        while (node is not null)
        {
            if (node is UIElement u && (u.Visibility != Visibility.Visible || u.Opacity <= 0.01)) return false;
            if (ReferenceEquals(node, root)) return true;
            node = VisualTreeHelper.GetParent(node);
        }
        return false;
    }
}
