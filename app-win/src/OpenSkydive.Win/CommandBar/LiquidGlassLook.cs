using System.Globalization;
using WinUI.Composition.Hlsl;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The command bar's liquid-glass look, tuned after the open-source liquid-glass engine by Bilal Abdullah Gürşen
/// (github.com/bilalgursen/liquid-glass, MIT; its bezel optics come from Glisse, github.com/0kzh/glisse, MIT). No code
/// is copied: the WinUI.Composition.Hlsl shader already does Snell refraction, spectral dispersion, Fresnel and glare,
/// and these values make it read like that engine:
/// <list type="bullet">
/// <item>a circular bezel profile (the reference's height <c>sqrt(1-(1-t)^2)</c> and pull <c>1-sqrt((2-x)x)</c>),
/// so the backdrop bends hardest at the very rim and the middle stays flat;</item>
/// <item>colours read apart only over the outer part of the bezel (the reference splits along 0.2 of the pull);</item>
/// <item>a thin rim light from the upper left whose far side keeps about half its strength (the reference's studio
/// light: lit side 0.9, far side 0.55), a faint Fresnel glow and a shallow inner shade just inside the rim;</item>
/// <item>more saturated colour through the glass (vibrancy), and a light that leans towards the pointer
/// (<see cref="GlassLight"/>, the reference's cursor light at 0.4).</item>
/// </list>
/// <c>OPENSKYDIVE_GLASS_TUNE="Name=value;…"</c> overrides any brush property by name for tuning runs.
/// </summary>
static class LiquidGlassLook
{
    /// <summary>Light from the upper left, as an angle in window space (y down): atan2(-0.81, -0.58).</summary>
    public const double LightAngle = -2.19;

    /// <summary>The bar's tint over the glass (macOS darkGlass grey 0.16).</summary>
    const double Grey = 41 / 255.0;

    /// <summary>Tint over text-bearing cards (output, Agent and voice menus); a bright desktop raises it further.</summary>
    public const double ReadingTint = 0.66;

    /// <summary>The bar's tint (founder 2026-12-19: macOS liquid glass reads mid-grey over a light window).</summary>
    public const double BarTint = 0.45;

    /// <summary>The densest the tint goes: fully tinted glass, which the shader still lifts to <see cref="RenderedTint"/>.</summary>
    public const double MaxTint = 1.0;

    /// <summary>
    /// The lightest grey the glass may read as under text: white body text keeps 7.1:1 on it and the bar's secondary
    /// text (<see cref="BarInk.Secondary"/>) 4.8:1. macOS darkGlass over a white window reads about the same (#585858).
    /// </summary>
    public const double ReadableGrey = 88;

    /// <summary>
    /// How the shader renders the tint, measured on the ROG over a white desktop (ddagrab, 2026-12-24): tint 0.45, 0.6,
    /// 0.78, 0.9 and 1.0 read #FFFFFF, #DCDCDC, #9C9C9C, #727272 and #4F4F4F, a straight line in sRGB of
    /// <c>RenderedTint × t + (1 − t) × BackdropGain × backdrop</c>. Glare, Fresnel and saturation lift the backdrop well
    /// above a plain blend, so at the bar's 0.45 a white desktop shows through untouched and white text disappears.
    /// </summary>
    public const double RenderedTint = 79;

    /// <inheritdoc cref="RenderedTint"/>
    public const double BackdropGain = 1.68;

    /// <summary>
    /// The tint over a desktop whose brightest part is <paramref name="backdropGrey"/> (sRGB grey 0-255): the base tint,
    /// or as much more as keeps the glass at <see cref="ReadableGrey"/> or darker, up to <see cref="MaxTint"/>.
    /// </summary>
    public static double TintOver(double backdropGrey, double baseTint)
    {
        if (WebGlassLook.Active is { } web) return web.TintOver(backdropGrey, baseTint);
        var lifted = BackdropGain * backdropGrey;
        var need = lifted <= ReadableGrey ? 0 : (lifted - ReadableGrey) / (lifted - RenderedTint);
        return Math.Max(baseTint, Math.Min(need, MaxTint));
    }

    /// <summary>The bar's tint in the active look (<see cref="WebGlassLook"/> or the current one).</summary>
    public static double ActiveBarTint => WebGlassLook.Active?.BarTint ?? BarTint;

    /// <summary>The tint colour's grey (0-255) in the active look.</summary>
    public static byte ActiveGrey => WebGlassLook.Active is null ? (byte)41 : (byte)26;

    /// <summary>Tuning runs measure the raw shader tint: <c>OPENSKYDIVE_GLASS_TUNE="Legibility=0"</c> keeps the base tint.</summary>
    public static bool Legibility => !(tune ?? "").Contains("Legibility=0", StringComparison.OrdinalIgnoreCase);

    public static LiquidGlassBrush Dark(double radius, bool reading) =>
        WebGlassLook.Active is { } web ? Tune(reading, web.Dark(radius, reading)) : Tune(reading, new LiquidGlassBrush
    {
        CornerRadius = radius,
        BlurRadius = 18,
        Saturation = 1.5,
        Vibrance = 0.2,
        SurfaceProfile = LiquidGlassSurfaceProfile.ConvexCircle,
        ShapeRoundness = 2,
        // A narrow bezel keeps the bend at the rim of a 36-56 DIP pill instead of lensing the whole pill.
        BezelWidth = Math.Min(14, radius * 0.55),
        RefractionStrength = 18,
        DispersionStrength = 1.0,
        DispersionRange = 0.7,
        BorderThickness = 1.2,
        HighlightStrength = 0.55,
        HighlightSharpness = 2.5,
        SpecularWidth = 1.2,
        LightAngle = LightAngle,
        RefFresnelFactor = 12,
        RefFresnelRange = 8,
        RefFresnelHardness = 30,
        GlareFactor = 18,
        GlareRange = 6,
        GlareHardness = 40,
        GlareConvergence = 45,
        GlareOppositeFactor = 55,
        GlareAngle = GlareAngleFor(LightAngle),
        InnerShadowStrength = 0.12,
        TintRed = Grey, TintGreen = Grey, TintBlue = Grey,
        TintOpacity = reading ? ReadingTint : BarTint,
        FallbackColor = HudGlass.Tint,
    });

    /// <summary>Glass with no tint, rim or highlight: under a <see cref="GlassBlob"/> that draws them for a merged shape.</summary>
    public static LiquidGlassBrush Frost(double radius) => WebGlassLook.Active is { } web ? web.Frost(radius) : new()
    {
        CornerRadius = radius,
        BlurRadius = 18,
        Saturation = 1.5,
        RefractionStrength = 0,
        DispersionStrength = 0,
        BorderThickness = 0,
        HighlightStrength = 0,
        InnerShadowStrength = 0,
        TintOpacity = 0,
        FallbackColor = Windows.UI.Color.FromArgb(0, 0, 0, 0),
    };

    /// <summary>
    /// The shader's glare direction in degrees for a light angle in radians: its glare reads the normal against
    /// (sin g, cos g) where the specular light reads it against (cos a, sin a), so g = 90° − a.
    /// </summary>
    public static double GlareAngleFor(double lightAngle)
    {
        var g = 90 - lightAngle * 180 / Math.PI;
        while (g > 180) g -= 360;
        while (g < -180) g += 360;
        return g;
    }

    static string? tune = Environment.GetEnvironmentVariable("OPENSKYDIVE_GLASS_TUNE");

    /// <summary>The thin XAML rim drawn over the glass as well as the shader's own (tune <c>XamlRim=0</c> drops it).</summary>
    public static bool XamlRim => !(tune ?? "").Contains("XamlRim=0", StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// Applies <c>OPENSKYDIVE_GLASS_TUNE</c> (diagnostics only). A name prefixed <c>Bar.</c> or <c>Reading.</c> tunes only
    /// that kind of surface; unknown names and bad values are ignored.
    /// </summary>
    static LiquidGlassBrush Tune(bool reading, LiquidGlassBrush brush)
    {
        if (string.IsNullOrWhiteSpace(tune)) return brush;
        foreach (var pair in tune.Split(';', StringSplitOptions.RemoveEmptyEntries))
        {
            var kv = pair.Split('=', 2);
            if (kv.Length != 2) continue;
            var name = kv[0].Trim();
            if (name.StartsWith("Bar.")) { if (reading) continue; name = name[4..]; }
            else if (name.StartsWith("Reading.")) { if (!reading) continue; name = name[8..]; }
            var prop = typeof(LiquidGlassBrush).GetProperty(name);
            if (prop is null || !prop.CanWrite) continue;
            try
            {
                object value = prop.PropertyType.IsEnum
                    ? Enum.Parse(prop.PropertyType, kv[1].Trim(), ignoreCase: true)
                    : Convert.ChangeType(kv[1].Trim(), prop.PropertyType, CultureInfo.InvariantCulture);
                prop.SetValue(brush, value);
            }
            catch (Exception e) { LiquidGlass.Trace($"tune {pair}: {e.Message}"); }
        }
        return brush;
    }
}
