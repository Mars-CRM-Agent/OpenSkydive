using Windows.UI;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Text colours on the bar's dark glass, as macOS's dark-scheme label colours on its HUD: white for body text, white
/// at 0.75 for secondary lines (status, times, menu headers and details), and white at 0.6 for the placeholder. They are
/// translucent white, not fixed greys, so they stay lighter than the glass however dark <see cref="GlassLegibility"/>
/// makes it: a fixed #686868 placeholder read 1.6:1 on the glass over a white window and 2.9:1 over a dark one.
/// </summary>
static class BarInk
{
    public static readonly Color Primary = Color.FromArgb(255, 255, 255, 255);
    public static readonly Color Secondary = Color.FromArgb(190, 255, 255, 255);
    public static readonly Color Placeholder = Color.FromArgb(153, 255, 255, 255);

    /// <summary>
    /// The lightest grey (sRGB 0-255) a background may be for <paramref name="ink"/> (drawn over it at its alpha) to keep
    /// <paramref name="ratio"/>, WCAG AA 4.5:1 by default: about 118 for white body text and 93 for <see cref="Secondary"/>.
    /// </summary>
    public static double MaxBackdropGrey(Color ink, double ratio = 4.5)
    {
        double a = ink.A / 255.0, lo = 0, hi = 255;
        for (int k = 0; k < 16; k++)
        {
            double g = (lo + hi) / 2, t = a * ink.G + (1 - a) * g;
            double lt = VoiceGlowKit.GlowShield.Lum(t / 255, t / 255, t / 255), lg = VoiceGlowKit.GlowShield.Lum(g / 255, g / 255, g / 255);
            if ((lt + 0.05) / (lg + 0.05) >= ratio) lo = g; else hi = g;
        }
        return lo;
    }
}
