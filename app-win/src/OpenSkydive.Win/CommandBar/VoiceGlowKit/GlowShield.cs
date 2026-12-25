using System;

namespace OpenSkydive.CommandBar.VoiceGlowKit;

/// <summary>
/// Keeps text readable over the listening glow without drawing a shape: it works out how much the glow must dim under
/// each text box, spreads that need into a smooth field (a band across the bar, fading towards its top and bottom
/// edges) and scales the glow's premultiplied pixels by it. Hue and motion stay as they are; where the glow is already
/// dark enough nothing dims, so the band only shows while a bright lobe passes behind the words.
/// </summary>
internal static class GlowShield
{
    /// <summary>Points past each side of a text box whose glow must already meet the limit.</summary>
    public const double Pad = 3;

    /// <summary>
    /// How far, in points, the need spreads before it is blurred: across the whole bar horizontally (a band has no
    /// ends to show), a little vertically.
    /// </summary>
    public const double SpreadX = double.PositiveInfinity, SpreadY = 3;

    /// <summary>Gaussian blur of the field, in points (standard deviation); vertically it reaches the bar's edges.</summary>
    public const double BlurX = 8, BlurY = 9;

    /// <summary>The contrast the shield aims for: WCAG AA 4.5:1 with a small margin.</summary>
    public const double TargetRatio = 5.0;

    /// <summary>
    /// How much lighter an HDR desktop shows the glow over the glass than plain linear-light blending predicts: on the
    /// ROG's HDR display the shielded glow measured 2.0-2.45 times the modelled contribution.
    /// </summary>
    public const double HdrGain = 2.5;

    /// <summary>
    /// Seconds the band takes to come in (time constant) when text needs it, and to go again when it does not: it eases
    /// in and out with the words instead of flashing.
    /// </summary>
    public const double RiseSeconds = 0.08, FallSeconds = 0.35;

    /// <summary>A text box in points and the lightest glass grey (sRGB 0-255) its ink stays readable over.</summary>
    public readonly record struct Box(double Left, double Top, double Right, double Bottom, double MaxGrey);

    [ThreadStatic] static float[]? need, fieldA, fieldB;

    /// <summary>
    /// Dims <paramref name="bytes"/> (premultiplied BGRA, <paramref name="bw"/> by <paramref name="bh"/>, <paramref name="sx"/>
    /// by <paramref name="sy"/> points per pixel) so that over glass of grey <paramref name="glassGrey"/> the glow under
    /// every box reads no lighter than its <see cref="Box.MaxGrey"/>. <paramref name="shown"/> (one per pixel, kept by
    /// the caller) is the dimming on screen, eased towards the new field over <paramref name="dt"/> seconds.
    /// </summary>
    public static void Apply(byte[] bytes, int bw, int bh, double sx, double sy, ReadOnlySpan<Box> boxes, double glassGrey,
        float[] shown, double dt)
    {
        int n = bw * bh;
        if (need == null || need.Length != n) { need = new float[n]; fieldA = new float[n]; fieldB = new float[n]; }
        var req = need; var a = fieldA!; var b = fieldB!;
        Array.Clear(req);
        double glass = glassGrey / 255;
        bool any = false;
        foreach (var box in boxes)
            if (box.MaxGrey < 255) any |= Need(bytes, bw, bh, sx, sy, box, glass, req);
        if (!any) { Ease(bytes, n, null, 1, shown, dt); return; }

        // Spread (max filter), then blur (Gaussian), horizontally into a and vertically into b.
        int rx = double.IsPositiveInfinity(SpreadX) ? bw : (int)Math.Ceiling(SpreadX / sx), ry = (int)Math.Ceiling(SpreadY / sy);
        Spread(req, a, bw, bh, rx, 1, bw);
        Spread(a, b, bw, bh, ry, bw, bh);
        if (rx < bw) { Blur(b, a, bw, bh, BlurX / sx, 1, bw); Array.Copy(a, b, n); }
        Blur(b, a, bw, bh, BlurY / sy, bw, bh);

        // Where the blur fell short of the need, raise the whole field: scaling keeps it smooth, clipping would cut an edge.
        double lift = 1;
        for (int p = 0; p < n; p++) if (req[p] > 0) lift = Math.Max(lift, req[p] / Math.Max(1e-6, a[p]));
        Ease(bytes, n, a, lift, shown, dt);
    }

    /// <summary>Eases <paramref name="shown"/> towards the field (none when null) and dims the pixels by it.</summary>
    static void Ease(byte[] bytes, int n, float[]? field, double lift, float[] shown, double dt)
    {
        double rise = 1 - Math.Exp(-dt / RiseSeconds), fall = 1 - Math.Exp(-dt / FallSeconds);
        for (int p = 0; p < n; p++)
        {
            double target = field == null ? 0 : Math.Min(1, field[p] * lift), now = shown[p];
            now += (target - now) * (target > now ? rise : fall);
            shown[p] = (float)(now < 1e-4 ? 0 : now);
            if (shown[p] <= 0) continue;
            double scale = 1 - shown[p];
            int i = p * 4;
            for (int c = 0; c < 4; c++) bytes[i + c] = (byte)Math.Round(bytes[i + c] * scale);
        }
    }

    /// <summary>The dimming (1 - scale) each pixel under the padded box needs to meet the box's limit.</summary>
    static bool Need(byte[] bytes, int bw, int bh, double sx, double sy, Box box, double glass, float[] req)
    {
        double limit = Lum(box.MaxGrey / 255, box.MaxGrey / 255, box.MaxGrey / 255);
        int x0 = Math.Max(0, (int)((box.Left - Pad) / sx)), x1 = Math.Min(bw - 1, (int)Math.Ceiling((box.Right + Pad) / sx));
        int y0 = Math.Max(0, (int)((box.Top - Pad) / sy)), y1 = Math.Min(bh - 1, (int)Math.Ceiling((box.Bottom + Pad) / sy));
        bool any = false;
        for (int py = y0; py <= y1; py++)
            for (int px = x0; px <= x1; px++)
            {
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
                req[py * bw + px] = (float)Math.Max(req[py * bw + px], 1 - lo);
                any = true;
            }
        return any;
    }

    /// <summary>Max filter of radius <paramref name="r"/> along one axis (step 1 for rows, <paramref name="bw"/> for columns).</summary>
    static void Spread(float[] src, float[] dst, int bw, int bh, int r, int step, int len)
    {
        int lines = step == 1 ? bh : bw;
        for (int l = 0; l < lines; l++)
        {
            int start = step == 1 ? l * bw : l;
            if (r >= len - 1)
            {
                // The whole line: one maximum.
                float all = 0;
                for (int k = 0; k < len; k++) all = Math.Max(all, src[start + k * step]);
                for (int k = 0; k < len; k++) dst[start + k * step] = all;
                continue;
            }
            for (int j = 0; j < len; j++)
            {
                float m = 0;
                for (int k = Math.Max(0, j - r); k <= Math.Min(len - 1, j + r); k++) m = Math.Max(m, src[start + k * step]);
                dst[start + j * step] = m;
            }
        }
    }

    /// <summary>Gaussian blur of standard deviation <paramref name="sigma"/> pixels along one axis, edges clamped.</summary>
    static void Blur(float[] src, float[] dst, int bw, int bh, double sigma, int step, int len)
    {
        int r = Math.Max(1, (int)Math.Ceiling(3 * sigma));
        var w = new double[2 * r + 1];
        double sum = 0;
        for (int k = -r; k <= r; k++) sum += w[k + r] = Math.Exp(-k * k / (2 * sigma * sigma));
        int lines = step == 1 ? bh : bw;
        for (int l = 0; l < lines; l++)
        {
            int start = step == 1 ? l * bw : l;
            for (int j = 0; j < len; j++)
            {
                double s = 0;
                for (int k = -r; k <= r; k++) s += w[k + r] * src[start + Math.Clamp(j + k, 0, len - 1) * step];
                dst[start + j * step] = (float)(s / sum);
            }
        }
    }

    /// <summary>
    /// Relative luminance of premultiplied glow (scaled by <paramref name="k"/>) over grey glass, as the brighter of two
    /// compositors: one blending the sRGB values (SDR desktops) and one blending in linear light with the glow's
    /// contribution raised by <see cref="HdrGain"/> (HDR desktops, where a translucent glow reads much lighter).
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
        return Math.Max(srgb, lg + HdrGain * (linear - lg));
    }

    /// <summary>WCAG relative luminance of an sRGB colour (channels 0-1).</summary>
    public static double Lum(double r, double g, double b) => 0.2126 * Lin(r) + 0.7152 * Lin(g) + 0.0722 * Lin(b);

    static double Lin(double c) => c <= 0.04045 ? c / 12.92 : Math.Pow((Math.Min(1, c) + 0.055) / 1.055, 2.4);
}
