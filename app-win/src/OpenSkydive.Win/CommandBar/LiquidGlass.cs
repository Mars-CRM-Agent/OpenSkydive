using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Media;
using Windows.Graphics.Capture;
using WinUI.Composition.Hlsl;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Refractive liquid glass for the command bar's windows, after macOS <c>glassEffect</c>: the WinUI.LiquidGlass
/// HLSL material (Snell refraction on a curved bezel, dispersion, blur) over a live copy of the desktop that
/// <see cref="DesktopFeed"/> puts under the glass, with the look in <see cref="LiquidGlassLook"/>. On by default;
/// <c>OPENSKYDIVE_LIQUID_GLASS=0</c>, a system without borderless window capture or the Magnification API, or a
/// setting <see cref="GlassPolicy"/> steps down for (transparency off, high contrast, energy saver, Remote Desktop,
/// software rendering) keeps the blur-only <see cref="HudBackdrop"/>. <c>OPENSKYDIVE_LIQUID_GLASS=1</c> skips the
/// policy (for tests).
/// </summary>
static class LiquidGlass
{
    static bool? enabled;

    public static bool Enabled => enabled ??= Trace(Probe());
    public static event Action? Disabled;

    public static void Disable(string reason)
    {
        if (enabled == false) return;
        enabled = false;
        Trace($"disabled: {reason}");
        Disabled?.Invoke();
    }

    static bool Trace(bool on) { Trace($"enabled={on}"); return on; }

    static bool Probe()
    {
        var env = Environment.GetEnvironmentVariable("OPENSKYDIVE_LIQUID_GLASS");
        if (env == "0") return false;
        try
        {
            if (env != "1" && GlassPolicy.Blocker() is { } reason) { Trace($"policy: {reason}"); return false; }
            if (!GraphicsCaptureSession.IsSupported()) return false;
            if (!MagnifierSource.TryInitialize()) return false;
            // The material's native DLLs need the Visual C++ runtime (shipped beside the exe by build.ps1).
            foreach (var dll in new[] { "WinUI.Composition.Hlsl.dll", "WinUI.LiquidGlass.dll" })
                if (!System.Runtime.InteropServices.NativeLibrary.TryLoad(Path.Combine(AppContext.BaseDirectory, dll), out _)) return false;
            // Without IsBorderRequired (Windows 10 before 20348) a yellow capture border would frame the screen.
            if (!Windows.Foundation.Metadata.ApiInformation.IsPropertyPresent("Windows.Graphics.Capture.GraphicsCaptureSession", "IsBorderRequired"))
                return false;
            _ = GraphicsCaptureAccess.RequestAccessAsync(GraphicsCaptureAccessKind.Borderless).AsTask().ContinueWith(t =>
            {
                if (t.IsFaulted || t.Result != Windows.Security.Authorization.AppCapabilityAccess.AppCapabilityAccessStatus.Allowed)
                    Disable($"borderless={(t.IsFaulted ? t.Exception?.GetBaseException().Message : t.Result.ToString())}");
            });
            GlassPolicy.Watch();
            return true;
        }
        catch { return false; }
    }

    /// <summary>Diagnostics for parity runs: <c>OPENSKYDIVE_GLASS_TRACE=1</c> appends to liquid-glass.log in the log dir.</summary>
    public static void Trace(string line)
    {
        if (Environment.GetEnvironmentVariable("OPENSKYDIVE_GLASS_TRACE") != "1") return;
        var dir = Environment.GetEnvironmentVariable("OPENSKYDIVE_LOG_DIR") ?? Path.GetTempPath();
        try { File.AppendAllText(Path.Combine(dir, "liquid-glass.log"), $"{DateTime.Now:HH:mm:ss.fff} {line}{Environment.NewLine}"); } catch { }
    }

    /// <summary>
    /// The fill a <see cref="GlassBlob"/> draws over <see cref="Frost"/> during a morph: the same tint as
    /// <see cref="Dark"/>, which <see cref="GlassLegibility"/> raises over a bright desktop.
    /// </summary>
    public static Windows.UI.Color BlobTint => GlassLegibility.BlobTint;

    /// <summary>
    /// The command bar's dark glass (Glass.swift darkGlass, grey 0.16) as refractive material; <paramref name="reading"/>
    /// for cards of body text, which take a denser tint (<see cref="LiquidGlassLook.ReadingTint"/>).
    /// </summary>
    public static Brush Dark(double radius, bool reading = false) => LiquidGlassLook.Dark(radius, reading);

    /// <summary>Glass with no tint, rim or highlight: under a <see cref="GlassBlob"/> that draws them for a merged shape.</summary>
    public static Brush Frost(double radius) => LiquidGlassLook.Frost(radius);

    /// <summary>Keeps a brush's raster scale on its XAML root's, which the HLSL sampler cannot infer itself.</summary>
    public static void Bind(FrameworkElement element, Brush brush)
    {
        if (brush is not LiquidGlassBrush glass) return;
        void Sync() { if (element.XamlRoot is { } root) glass.RasterizationScale = root.RasterizationScale; }
        Sync();
        element.Loaded += (_, _) => Sync();
        GlassLegibility.Track(element, glass);
    }
}
