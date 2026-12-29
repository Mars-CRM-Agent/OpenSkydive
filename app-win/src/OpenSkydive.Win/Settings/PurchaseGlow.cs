using System.Diagnostics;
using System.Numerics;
using Microsoft.Graphics.Canvas;
using Microsoft.Graphics.Canvas.Brushes;
using Microsoft.Graphics.Canvas.Text;
using Microsoft.Graphics.Canvas.UI.Xaml;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using OpenSkydive.Design.Motion;
using Windows.UI;

namespace OpenSkydive.Win.Settings;

/// <summary>
/// The flame at the foot of the plan card: the website's glyph field (site/pricing-field.js), number for number, as the
/// macOS PurchaseGlow.swift. "0" and "1" drift up in amber to orange over a warm wash, across the whole card. One still
/// frame while Windows Animation Effects are off.
/// </summary>
internal sealed class PurchaseGlow
{
    const float Cell = 15;
    readonly CanvasControl canvas = new() { Height = 112, VerticalAlignment = VerticalAlignment.Bottom, IsHitTestVisible = false, ClearColor = Microsoft.UI.Colors.Transparent };
    readonly CanvasTextFormat font = new() { FontFamily = "Consolas", FontSize = 12, FontWeight = FontWeights.SemiBold, HorizontalAlignment = CanvasHorizontalAlignment.Center, VerticalAlignment = CanvasVerticalAlignment.Center };
    readonly DispatcherTimer timer = new() { Interval = TimeSpan.FromMilliseconds(40) };
    readonly Stopwatch clock = Stopwatch.StartNew();

    public FrameworkElement Element => canvas;

    public PurchaseGlow()
    {
        canvas.Draw += Draw;
        timer.Tick += (_, _) => canvas.Invalidate();
        canvas.Loaded += (_, _) => { if (SkydiveMotion.Enabled) timer.Start(); };
        canvas.Unloaded += (_, _) => timer.Stop();
    }

    void Draw(CanvasControl sender, CanvasDrawEventArgs args)
    {
        float w = (float)sender.ActualWidth, h = (float)sender.ActualHeight;
        if (w <= 0 || h <= 0) return;
        var t = SkydiveMotion.Enabled ? clock.Elapsed.TotalSeconds : 1;
        var draw = args.DrawingSession;
        // The website's mask (site/pricing.css `.plan .field`), from the foot up.
        using var mask = Vertical(sender, h, 0, (0, White(1)), (0.3f, White(1)), (0.58f, White(0.35)), (0.78f, White(0)), (1, White(0)));
        using var layer = draw.CreateLayer(mask);
        using (var wash = Vertical(sender, h, h * 0.25f, (0, PurchaseStyle.Alpha(PurchaseStyle.Amber, 0.28)), (1, PurchaseStyle.Alpha(PurchaseStyle.Orange, 0.28))))
            draw.FillRectangle(0, h * 0.25f, w, h * 0.75f, wash);
        int cols = (int)Math.Ceiling(w / Cell), rows = (int)Math.Ceiling(h / Cell);
        for (var r = 0; r < rows; r++)
        {
            var lift = 1 - (r + 0.5) / rows; // 0 at the foot, 1 at the top
            var rise = 1.2 - lift * 1.35;
            if (rise <= 0) continue;
            var ink = Ink(lift / 0.75);
            for (var c = 0; c < cols; c++)
            {
                var seed = Hash(c * 3.7 + 1, r * 5.3 + 2);
                // Sampling further down the noise as time passes moves its shapes up the card.
                var n = Noise(c * 0.16, r * 0.16 + t * 0.55) * 0.75 + Noise(c * 0.5 + 9, r * 0.5 + t * 1.3) * 0.25;
                var v = n * rise + (seed - 0.5) * 0.18;
                if (v < 0.38) continue;
                var alpha = Math.Clamp(Math.Min(0.92, (v - 0.34) * 1.9) * (0.7 + 0.3 * Math.Sin(t * 3 + seed * 20)), 0, 1);
                var glyph = Hash(c + Math.Floor(t * (2 + seed * 3)), r) > 0.5 ? "1" : "0";
                draw.DrawText(glyph, new Vector2((c + 0.5f) * Cell, (r + 0.5f) * Cell), PurchaseStyle.Alpha(ink, alpha), font);
            }
        }
    }

    static Color White(double alpha) => PurchaseStyle.Alpha(Microsoft.UI.Colors.White, alpha);

    static CanvasLinearGradientBrush Vertical(CanvasControl canvas, float from, float to, params (float At, Color Colour)[] stops) =>
        new(canvas, [.. stops.Select(s => new CanvasGradientStop { Position = s.At, Color = s.Colour })]) { StartPoint = new Vector2(0, from), EndPoint = new Vector2(0, to) };

    /// <summary>Amber at the foot to orange at a quarter from the top.</summary>
    static Color Ink(double at)
    {
        var p = Math.Clamp(at, 0, 1);
        Color a = PurchaseStyle.Amber, b = PurchaseStyle.Orange;
        byte Mix(byte x, byte y) => (byte)Math.Round(x + (y - x) * p);
        return Color.FromArgb(255, Mix(a.R, b.R), Mix(a.G, b.G), Mix(a.B, b.B));
    }

    // Smooth value noise on a lattice.
    static double Hash(double x, double y) { var s = Math.Sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.Floor(s); }

    static double Noise(double x, double y)
    {
        double xi = Math.Floor(x), yi = Math.Floor(y);
        static double Ease(double v) => v * v * (3 - 2 * v);
        double xf = Ease(x - xi), yf = Ease(y - yi);
        double a = Hash(xi, yi), b = Hash(xi + 1, yi), c = Hash(xi, yi + 1), d = Hash(xi + 1, yi + 1);
        return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
    }
}
