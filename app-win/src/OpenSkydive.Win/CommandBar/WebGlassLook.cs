using WinUI.Composition.Hlsl;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Prototype looks after the Mars web glass (Mars_CRM web <c>GlassMaterial.css</c> dark values and <c>glassLens.ts</c>),
/// for a side-by-side choice against the current look (founder 2026-12-25). Off unless
/// <c>OPENSKYDIVE_GLASS_LOOK</c> names one; the default stays <see cref="LiquidGlassLook"/>.
/// <list type="bullet">
/// <item><c>web</c> (A): the web's dark composer and panel. Near-black fill rgb(26,26,26) at 70 % on the bar and 90 % on
/// cards of text, 16 px frost at 150 % saturation, the rim bent only inside a bezel of three tenths of the short side
/// (at most 30 px) with iOS dispersion 0.2, and a thin rim shine from the upper left. No glare, Fresnel glow or inner
/// shade: the web has none. The XAML rim and sheen over the glass (GlassSurface DarkEdge) already carry the web's edge
/// gradient and inset lines.</item>
/// <item><c>web-legible</c> (B): A with a denser fill (78 % / 92 %), a softer 24 px frost and less saturation, so a white
/// or busy desktop shows through as texture, not as words, and a darker floor over bright desktops.</item>
/// </list>
/// Each look carries its own calibration of how the shader renders its tint (measured on the ROG over a white desktop),
/// which <see cref="GlassLegibility"/> uses to keep the bar's text as readable as the current look's or more.
/// </summary>
sealed record WebGlassLook(
    string Name,
    double BarTint,
    double ReadingTint,
    double Blur,
    double Saturation,
    double ReadableGrey,
    double RenderedTint,
    double BackdropGain)
{
    /// <summary>Web dark fill rgb(26, 26, 26).</summary>
    public const double Grey = 26 / 255.0;

    public static readonly WebGlassLook A = new("web", BarTint: 0.70, ReadingTint: 0.90, Blur: 16, Saturation: 1.5,
        ReadableGrey: 88, RenderedTint: 26, BackdropGain: 1.0);

    public static readonly WebGlassLook B = new("web-legible", BarTint: 0.78, ReadingTint: 0.92, Blur: 24, Saturation: 1.3,
        ReadableGrey: 64, RenderedTint: 26, BackdropGain: 1.0);

    /// <summary>The look <c>OPENSKYDIVE_GLASS_LOOK</c> asks for, or null for the current one.</summary>
    public static readonly WebGlassLook? Active = Environment.GetEnvironmentVariable("OPENSKYDIVE_GLASS_LOOK")?.Trim().ToLowerInvariant() switch
    {
        "web" or "a" => A,
        "web-legible" or "b" => B,
        _ => null,
    };

    /// <summary>Same rule as <see cref="LiquidGlassLook.TintOver"/>, on this look's own calibration and floor.</summary>
    public double TintOver(double backdropGrey, double baseTint)
    {
        var lifted = BackdropGain * backdropGrey;
        var need = lifted <= ReadableGrey ? 0 : (lifted - ReadableGrey) / (lifted - RenderedTint);
        return Math.Max(baseTint, Math.Min(need, LiquidGlassLook.MaxTint));
    }

    /// <summary>Width of the bending band: three tenths of the short side, at most 30 px (glassLensMap bezelWidth).</summary>
    public static double Bezel(double radius) => Math.Clamp(radius * 2 * 0.3, 2, 30);

    public LiquidGlassBrush Dark(double radius, bool reading) => new()
    {
        CornerRadius = radius,
        BlurRadius = Blur,
        Saturation = Saturation,
        Vibrance = 0,
        SurfaceProfile = LiquidGlassSurfaceProfile.ConvexCircle,
        ShapeRoundness = 2,
        BezelWidth = Bezel(radius),
        // glassLensMap: the rim reads 0.7 of the band further in.
        RefractionStrength = 0.7 * Bezel(radius),
        DispersionStrength = 0.2,
        DispersionRange = 0.7,
        // --mars-glass-shine (dark): a 1.22 px line, 22 % white from the upper left.
        BorderThickness = 1.22,
        HighlightStrength = 0.22,
        HighlightSharpness = 2.5,
        SpecularWidth = 1.0,
        LightAngle = LiquidGlassLook.LightAngle,
        RefFresnelFactor = 0,
        GlareFactor = 0,
        GlareOppositeFactor = 0,
        GlareAngle = LiquidGlassLook.GlareAngleFor(LiquidGlassLook.LightAngle),
        InnerShadowStrength = 0,
        TintRed = Grey, TintGreen = Grey, TintBlue = Grey,
        TintOpacity = reading ? ReadingTint : BarTint,
        FallbackColor = HudGlass.Tint,
    };

    public LiquidGlassBrush Frost(double radius) => new()
    {
        CornerRadius = radius,
        BlurRadius = Blur,
        Saturation = Saturation,
        RefractionStrength = 0,
        DispersionStrength = 0,
        BorderThickness = 0,
        HighlightStrength = 0,
        InnerShadowStrength = 0,
        TintOpacity = 0,
        FallbackColor = Windows.UI.Color.FromArgb(0, 0, 0, 0),
    };
}
