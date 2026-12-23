using System.Numerics;
using Microsoft.Graphics.Canvas.Brushes;
using Microsoft.Graphics.Canvas.Text;
using Microsoft.Graphics.Canvas.UI.Xaml;
using Microsoft.UI.Xaml;
using OpenSkydive.Design.Motion;
using Windows.UI;

namespace OpenSkydive.Win.Settings;

/// <summary>
/// The orange-to-amber 0/1 glow at the foot of the plan card, as the website's pricing cards and the macOS card
/// (OnboardingBackdrop.cs draws the same field for the whole onboarding window). Still while motion is off.
/// </summary>
internal sealed class PurchaseGlow
{
    const float Cell = 14;
    static readonly Color Rim = Shell.WindowChrome.Hex(0xF97316), Core = PurchaseStyle.Amber;
    readonly CanvasControl canvas = new() { Height = 96, VerticalAlignment = VerticalAlignment.Bottom, IsHitTestVisible = false, ClearColor = Microsoft.UI.Colors.Transparent };
    readonly CanvasTextFormat font = new() { FontFamily = "Consolas", FontSize = 11 };
    readonly DispatcherTimer timer = new() { Interval = TimeSpan.FromMilliseconds(66) };
    float time;

    public FrameworkElement Element => canvas;

    public PurchaseGlow()
    {
        canvas.Draw += Draw;
        timer.Tick += (_, _) => { time += 0.066f; canvas.Invalidate(); };
        canvas.Loaded += (_, _) => { if (SkydiveMotion.Enabled) timer.Start(); };
        canvas.Unloaded += (_, _) => timer.Stop();
    }

    void Draw(CanvasControl sender, CanvasDrawEventArgs args)
    {
        float w = (float)sender.ActualWidth, h = (float)sender.ActualHeight;
        if (w <= 0 || h <= 0) return;
        var centre = new Vector2(w * 0.5f, h * 1.1f);
        float rx = w * 0.62f, ry = h * 0.95f;
        CanvasGradientStop[] stops =
        [
            new() { Position = 0, Color = PurchaseStyle.Alpha(Core, 0.85) }, new() { Position = 0.45f, Color = PurchaseStyle.Alpha(Rim, 0.5) },
            new() { Position = 0.8f, Color = PurchaseStyle.Alpha(Rim, 0.12) }, new() { Position = 1, Color = PurchaseStyle.Alpha(Rim, 0) }
        ];
        using (var fill = new CanvasRadialGradientBrush(sender, stops) { Center = centre, RadiusX = rx, RadiusY = ry })
            args.DrawingSession.FillRectangle(0, 0, w, h, fill);
        for (var r = 0; r * Cell < h; r++)
            for (var c = 0; c * Cell < w; c++)
            {
                var at = new Vector2(c * Cell + 3, r * Cell);
                var near = 1 - (new Vector2(at.X - centre.X, at.Y - centre.Y) / new Vector2(rx, ry)).Length();
                near += 0.08f * MathF.Sin(c * 0.45f + time * 0.8f) * MathF.Cos(r * 0.5f - time * 0.6f);
                if (near <= 0.05f || Noise(c * 127.1f + r * 311.7f) < 0.2f) continue;
                var glyph = Noise((c + MathF.Floor(time * 0.9f)) * 269.5f + r * 183.3f) > 0.5f ? "1" : "0";
                args.DrawingSession.DrawText(glyph, at, PurchaseStyle.Alpha(near > 0.55f ? Microsoft.UI.Colors.White : Core, Math.Clamp(near * 0.8, 0, 0.7)), font);
            }
    }

    static float Noise(float seed) { var v = MathF.Sin(seed) * 43758.5453f; return v - MathF.Floor(v); }
}
