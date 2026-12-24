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
    /// Dims <paramref name="bytes"/> (premultiplied BGRA, <paramref name="bw"/> by <paramref name="bh"/>, <paramref name="sx"/>
    /// by <paramref name="sy"/> points per pixel) inside the box (points) so the glow over glass of grey
    /// <paramref name="glassGrey"/> reads no lighter than grey <paramref name="maxGrey"/> (sRGB 0-255).
    /// </summary>
    public static void Apply(byte[] bytes, int bw, int bh, double sx, double sy,
        double left, double top, double right, double bottom, double glassGrey, double maxGrey)
    {
        if (maxGrey >= 255) return;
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

    /// <summary>Relative luminance of premultiplied glow (scaled by <paramref name="k"/>) over grey glass.</summary>
    static double Over(double r, double g, double b, double a, double k, double glass) =>
        Lum(k * r + (1 - k * a) * glass, k * g + (1 - k * a) * glass, k * b + (1 - k * a) * glass);

    /// <summary>WCAG relative luminance of an sRGB colour (channels 0-1).</summary>
    public static double Lum(double r, double g, double b) => 0.2126 * Lin(r) + 0.7152 * Lin(g) + 0.0722 * Lin(b);

    static double Lin(double c) => c <= 0.04045 ? c / 12.92 : Math.Pow((Math.Min(1, c) + 0.055) / 1.055, 2.4);
}
