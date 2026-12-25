using System;

namespace OpenSkydive.CommandBar.VoiceGlowKit;

/// <summary>
/// Keeps text readable over the listening glow: inside a text's box the glow's premultiplied pixels are scaled down
/// only where the glow over the glass would read lighter than the text allows. Hue, shape and motion stay as they are;
/// the dimming fades out over <see cref="Feather"/> points around the box, and pixels already dark enough are untouched.
/// </summary>
internal static class GlowShield
{
    /// <summary>Points over which the dimming fades to nothing outside a text box.</summary>
    public const double Feather = 10;

    /// <summary>
    /// Points the full dimming reaches past each side of a text box before it fades: the glow buffer has 2 points per
    /// pixel and is scaled up with linear filtering, so without it the undimmed glow just outside bleeds into the
    /// outermost strokes.
    /// </summary>
    public const double Pad = 4;

    /// <summary>
    /// The contrast the shield aims for, well above WCAG AA 4.5:1: compositors differ in how they blend the glow, and on
    /// an HDR desktop glow the models put at 5:1 read 3.4:1 under white text. At 7:1 the glow under white text is
    /// dimmed to about the glass itself, which keeps the words at 4.5:1 or better on screen.
    /// </summary>
    public const double TargetRatio = 7.0;

    /// <summary>
    /// Dims <paramref name="bytes"/> (premultiplied BGRA, <paramref name="bw"/> by <paramref name="bh"/>, <paramref name="sx"/>
    /// by <paramref name="sy"/> points per pixel) inside the box (points) so the glow over glass of grey
    /// <paramref name="glassGrey"/> reads no lighter than grey <paramref name="maxGrey"/> (sRGB 0-255).
    /// </summary>
    public static void Apply(byte[] bytes, int bw, int bh, double sx, double sy,
        double left, double top, double right, double bottom, double glassGrey, double maxGrey)
    {
        if (maxGrey >= 255) return;
        left -= Pad; top -= Pad; right += Pad; bottom += Pad;
        double limit = Lum(maxGrey / 255, maxGrey / 255, maxGrey / 255), glass = glassGrey / 255;
        int x0 = Math.Max(0, (int)((left - Feather) / sx)), x1 = Math.Min(bw - 1, (int)Math.Ceiling((right + Feather) / sx));
        int y0 = Math.Max(0, (int)((top - Feather) / sy)), y1 = Math.Min(bh - 1, (int)Math.Ceiling((bottom + Feather) / sy));
        for (int py = y0; py <= y1; py++)
        {
            double y = (py + 0.5) * sy, dy = Math.Max(0, Math.Max(top - y, y - bottom));
            for (int px = x0; px <= x1; px++)
            {
                double x = (px + 0.5) * sx, dx = Math.Max(0, Math.Max(left - x, x - right));
                double mask = 1 - Math.Min(1, Math.Sqrt(dx * dx + dy * dy) / Feather);
                if (mask <= 0) continue;
                int i = (py * bw + px) * 4;
                double b = bytes[i] / 255.0, g = bytes[i + 1] / 255.0, r = bytes[i + 2] / 255.0, a = bytes[i + 3] / 255.0;
                if (a <= 0 || Over(r, g, b, a, 1, glass) <= limit) continue;
                // The largest scale that keeps the glow over glass at or under the limit (it darkens as the scale drops).
                double lo = 0, hi = 1;
                for (int k = 0; k < 10; k++)
                {
                    double mid = (lo + hi) / 2;
                    if (Over(r, g, b, a, mid, glass) <= limit) lo = mid; else hi = mid;
                }
                double scale = 1 - mask * (1 - lo);
                for (int c = 0; c < 4; c++) bytes[i + c] = (byte)Math.Round(bytes[i + c] * scale);
            }
        }
    }

    /// <summary>
    /// Relative luminance of premultiplied glow (scaled by <paramref name="k"/>) over grey glass, as the brighter of two
    /// compositors: one blending the sRGB values (SDR desktops) and one blending in linear light (HDR or auto colour
    /// managed desktops, where a translucent glow reads markedly lighter).
    /// </summary>
    static double Over(double r, double g, double b, double a, double k, double glass)
    {
        double ka = k * a;
        double srgb = Lum(k * r + (1 - ka) * glass, k * g + (1 - ka) * glass, k * b + (1 - ka) * glass);
        if (ka <= 0) return srgb;
        double lg = Lin(glass);
        double linear = 0.2126 * (ka * Lin(r / a) + (1 - ka) * lg)
            + 0.7152 * (ka * Lin(g / a) + (1 - ka) * lg)
            + 0.0722 * (ka * Lin(b / a) + (1 - ka) * lg);
        return Math.Max(srgb, linear);
    }

    /// <summary>WCAG relative luminance of an sRGB colour (channels 0-1).</summary>
    public static double Lum(double r, double g, double b) => 0.2126 * Lin(r) + 0.7152 * Lin(g) + 0.0722 * Lin(b);

    static double Lin(double c) => c <= 0.04045 ? c / 12.92 : Math.Pow((Math.Min(1, c) + 0.055) / 1.055, 2.4);
}
