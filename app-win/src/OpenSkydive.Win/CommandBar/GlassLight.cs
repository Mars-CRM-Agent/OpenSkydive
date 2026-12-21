using System.Runtime.CompilerServices;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Input;
using Windows.Foundation;
using WinUI.Composition.Hlsl;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The glass light leans towards the pointer while it is over a glass window, after the liquid-glass reference's
/// cursor light (its <c>lean = lightMix * 0.4</c>): each brush's light direction becomes the upper-left studio light
/// mixed 40 % with the direction from the glass's centre to the pointer, and goes back when the pointer leaves. Only
/// the shader's light and glare angles change, so nothing is rebuilt; a move under 2° is not sent. Off when Windows
/// animations are off.
/// </summary>
static class GlassLight
{
    const double Lean = 0.4;
    const double MinStep = 2 * Math.PI / 180;

    static readonly List<(WeakReference<FrameworkElement> Element, WeakReference<LiquidGlassBrush> Brush)> tracked = [];
    static readonly ConditionalWeakTable<UIElement, object> hooked = new();
    static readonly ConditionalWeakTable<LiquidGlassBrush, StrongBox<double>> sent = new();

    /// <summary>Lets the pointer move this element's glass light.</summary>
    public static void Track(FrameworkElement element, LiquidGlassBrush brush)
    {
        tracked.RemoveAll(t => !t.Element.TryGetTarget(out var el) || !t.Brush.TryGetTarget(out _) || ReferenceEquals(el, element));
        tracked.Add((new WeakReference<FrameworkElement>(element), new WeakReference<LiquidGlassBrush>(brush)));
        void Hook()
        {
            if (element.XamlRoot?.Content is not UIElement root || hooked.TryGetValue(root, out _)) return;
            hooked.Add(root, new object());
            root.PointerMoved += (_, e) => Follow(root, e);
            root.PointerExited += (_, _) => Rest(root);
        }
        if (element.IsLoaded) Hook(); else element.Loaded += (_, _) => Hook();
    }

    static Windows.UI.ViewManagement.UISettings? settings;

    static bool Animations()
    {
        try { return (settings ??= new Windows.UI.ViewManagement.UISettings()).AnimationsEnabled; }
        catch { return true; }
    }

    static void Follow(UIElement root, PointerRoutedEventArgs e)
    {
        if (!Animations()) return;
        var pointer = e.GetCurrentPoint(root).Position;
        Each(root, (el, brush) =>
        {
            Point centre;
            try { centre = el.TransformToVisual(root).TransformPoint(new Point(el.ActualWidth / 2, el.ActualHeight / 2)); }
            catch (ArgumentException) { return; }
            var dx = pointer.X - centre.X;
            var dy = pointer.Y - centre.Y;
            var len = Math.Sqrt(dx * dx + dy * dy);
            if (len < 1) return;
            var bx = Math.Cos(LiquidGlassLook.LightAngle);
            var by = Math.Sin(LiquidGlassLook.LightAngle);
            Set(brush, Math.Atan2(by * (1 - Lean) + dy / len * Lean, bx * (1 - Lean) + dx / len * Lean));
        });
    }

    static void Rest(UIElement root) => Each(root, (_, brush) => Set(brush, LiquidGlassLook.LightAngle));

    static void Each(UIElement root, Action<FrameworkElement, LiquidGlassBrush> act)
    {
        foreach (var (weakEl, weakBrush) in tracked)
        {
            if (!weakEl.TryGetTarget(out var el) || !weakBrush.TryGetTarget(out var brush)) continue;
            if (!ReferenceEquals(el.XamlRoot?.Content, root) || el.ActualWidth <= 0) continue;
            act(el, brush);
        }
    }

    static void Set(LiquidGlassBrush brush, double angle)
    {
        var last = sent.GetOrCreateValue(brush);
        if (Math.Abs(Math.IEEERemainder(angle - last.Value, 2 * Math.PI)) < MinStep && last.Value != 0) return;
        last.Value = angle;
        brush.LightAngle = angle;
        brush.GlareAngle = LiquidGlassLook.GlareAngleFor(angle);
    }
}
