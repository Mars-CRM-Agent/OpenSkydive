using Microsoft.UI.Xaml;
using WinUI.Composition.Hlsl;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Keeps the bar's white text readable over a light desktop. At the liquid glass's tint (0.45, founder 2026-12-19) the
/// shader renders a white window behind the bar as pure white, so the white labels and icons vanish. macOS liquid glass
/// darkens itself over bright content; here each glass brush's tint rises with the brightest part of the desktop
/// behind its window (<see cref="BackdropLuma"/>), only as far as the text needs (<see cref="LiquidGlassLook.TintOver"/>),
/// so the glass reads no lighter than macOS darkGlass over white. Over a dark desktop nothing changes.
/// </summary>
static class GlassLegibility
{
    /// <summary>Most a tint moves per report (every 250 ms) while the desktop behind changes: a soft step, not a jump.</summary>
    const double Step = 0.12;

    static readonly List<(WeakReference<FrameworkElement> Element, WeakReference<LiquidGlassBrush> Brush, double Base)> tracked = [];
    static readonly Dictionary<nint, double> backdrop = [];
    static double barTint = LiquidGlassLook.ActiveBarTint;

    /// <summary>A tinted glass brush on this element; its tint at creation is its base (bar or reading).</summary>
    public static void Track(FrameworkElement element, LiquidGlassBrush brush)
    {
        if (brush.TintOpacity <= 0 || !LiquidGlassLook.Legibility) return; // Frost under a GlassBlob: the blob carries the tint
        tracked.RemoveAll(t => !t.Element.TryGetTarget(out _) || !t.Brush.TryGetTarget(out var b) || ReferenceEquals(b, brush));
        var baseTint = brush.TintOpacity;
        tracked.Add((new WeakReference<FrameworkElement>(element), new WeakReference<LiquidGlassBrush>(brush), baseTint));
        // A brush rebuilt while the window is shown (a card settling after its morph) starts at the window's tint.
        void Catch()
        {
            if (WindowOf(element) is var hwnd && hwnd != 0 && backdrop.TryGetValue(hwnd, out var grey))
                brush.TintOpacity = LiquidGlassLook.TintOver(grey, baseTint);
        }
        if (element.IsLoaded) Catch(); else element.Loaded += (_, _) => Catch();
    }

    /// <summary>The brightest desktop grey behind <paramref name="hwnd"/> (UI thread).</summary>
    public static void Backdrop(nint hwnd, double grey, bool jump)
    {
        backdrop[hwnd] = grey;
        foreach (var (weakEl, weakBrush, baseTint) in tracked)
        {
            if (!weakEl.TryGetTarget(out var el) || !weakBrush.TryGetTarget(out var brush) || WindowOf(el) != hwnd) continue;
            var target = LiquidGlassLook.TintOver(grey, baseTint);
            var now = brush.TintOpacity;
            var next = jump ? target : now + Math.Clamp(target - now, -Step, Step);
            if (Math.Abs(next - now) > 0.004) brush.TintOpacity = next;
            if (baseTint == LiquidGlassLook.ActiveBarTint) barTint = next;
        }
    }

    /// <summary>The fill of a <see cref="GlassBlob"/> (a menu growing out of its capsule): the bar's current tint.</summary>
    public static Windows.UI.Color BlobTint => Windows.UI.Color.FromArgb((byte)Math.Round(barTint * 255), LiquidGlassLook.ActiveGrey, LiquidGlassLook.ActiveGrey, LiquidGlassLook.ActiveGrey);

    static nint WindowOf(FrameworkElement element)
    {
        try
        {
            return element.XamlRoot?.ContentIslandEnvironment?.AppWindowId is { } id ? Microsoft.UI.Win32Interop.GetWindowFromWindowId(id) : 0;
        }
        catch { return 0; }
    }
}
