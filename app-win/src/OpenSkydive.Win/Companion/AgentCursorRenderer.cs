using System.Numerics;
using Microsoft.Graphics.Canvas;
using Microsoft.Graphics.Canvas.Brushes;
using Microsoft.Graphics.Canvas.Effects;
using Microsoft.Graphics.Canvas.Geometry;
using Microsoft.Graphics.Canvas.Text;
using Windows.UI;

namespace OpenSkydive.Companion;

/// <summary>
/// Draws the agent cursor exactly as the macOS companion does (AgentCursorGlyph.swift): the small rounded
/// pointer filled with the agent's accent (no system arrow, no tail), a soft accent aura under it, and the
/// accent name capsule. <see cref="Render"/> rasterises it offscreen with Win2D at the monitor's DPI into
/// premultiplied BGRA pixels for the layered window; <see cref="Draw"/> serves any other drawing session.
/// </summary>
internal static class AgentCursorRenderer
{
    /// <summary>Clear margin on every side of the 210 x 64 glyph so the blurred aura and shadows fade out
    /// inside the bitmap: a glow cut off by the window edge shows as a hard rectangle behind the pointer.</summary>
    public const float Pad = 48f;
    public const float DipWidth = 210f + 2 * Pad;
    public const float DipHeight = 64f + 2 * Pad;
    public const float TipDipX = 9f + Pad;
    public const float TipDipY = 9f + Pad;

    public static (byte[] Pixels, int WidthPx, int HeightPx) Render(string agent, CursorTint tint, bool dark, uint dpi)
    {
        // A pointer leaving the badge has no name plate yet.
        var width = string.IsNullOrEmpty(agent) ? 48 + 2 * Pad : DipWidth;

        var device = CanvasDevice.GetSharedDevice();
        using var target = new CanvasRenderTarget(device, width, DipHeight, dpi);
        using (var ds = target.CreateDrawingSession())
        {
            ds.Clear(Color.FromArgb(0, 0, 0, 0));
            Draw(ds, agent, tint, dark);
        }
        return (target.GetPixelBytes(), (int)target.SizeInPixels.Width, (int)target.SizeInPixels.Height);
    }

    /// <summary>Draws the glyph over a <see cref="DipWidth"/> x <see cref="DipHeight"/> DIP area, tip at
    /// (<see cref="TipDipX"/>, <see cref="TipDipY"/>); inside, the macOS layout (tip at 9, 9) starts at (Pad, Pad).</summary>
    public static void Draw(CanvasDrawingSession ds, string agent, CursorTint tint, bool dark)
    {
        var saved = ds.Transform;
        ds.Transform = Matrix3x2.CreateTranslation(Pad, Pad) * saved;
        DrawAura(ds, tint.Color, dark);
        DrawPointer(ds, tint, dark);
        DrawBadge(ds, agent, tint);
        ds.Transform = saved;
    }

    static Color WithAlpha(Color c, double a) => Color.FromArgb((byte)Math.Round(Math.Clamp(a, 0, 1) * 255), c.R, c.G, c.B);

    /// <summary>Draws what <paramref name="draw"/> paints, gaussian-blurred by <paramref name="sigma"/> DIPs
    /// (SwiftUI blur and shadow radii are standard deviations).</summary>
    static void DrawBlurred(CanvasDrawingSession ds, float sigma, Action<CanvasDrawingSession> draw)
    {
        using var list = new CanvasCommandList(ds);
        using (var inner = list.CreateDrawingSession()) draw(inner);
        using var blur = new GaussianBlurEffect
        {
            Source = list,
            BlurAmount = sigma,
            BorderMode = EffectBorderMode.Soft,
            Optimization = EffectOptimization.Quality,
        };
        ds.DrawImage(blur);
    }

    /// <summary>Two soft accent ellipses under the pointer only (none under the name capsule).</summary>
    static void DrawAura(CanvasDrawingSession ds, Color accent, bool dark)
    {
        // Ellipse 42 x 34 at (-4, 8), blur 14; ellipse 26 x 20 at (4, 13), blur 8.
        var wide = WithAlpha(accent, dark ? 0.34 : 0.24);
        DrawBlurred(ds, 14f, s => s.FillEllipse(-4f + 21f, 8f + 17f, 21f, 17f, wide));
        var core = WithAlpha(accent, dark ? 0.68 : 0.52);
        DrawBlurred(ds, 8f, s => s.FillEllipse(4f + 13f, 13f + 10f, 13f, 10f, core));
    }

    internal static ICanvasBrush CreateFillBrush(ICanvasResourceCreator rc, CursorTint tint, float x, float y, float w, float h)
    {
        if (tint.Gradient is not { Length: >= 2 } g) return new CanvasSolidColorBrush(rc, tint.Color);
        var stops = new CanvasGradientStop[g.Length];
        for (var i = 0; i < g.Length; i++)
            stops[i] = new CanvasGradientStop { Position = (float)i / (g.Length - 1), Color = g[i] };
        return new CanvasLinearGradientBrush(rc, stops)
        {
            StartPoint = new Vector2(x, y),
            EndPoint = new Vector2(x + w, y + h),
        };
    }

    /// <summary>AgentPointerShape: rounded triangle, tip at top-left, soft corners, a slight concave tail.</summary>
    static CanvasGeometry PointerGeometry(ICanvasResourceCreator rc, float ox, float oy, float w, float h)
    {
        Vector2 Pt(float x, float y) => new(ox + x * w, oy + y * h);
        using var pb = new CanvasPathBuilder(rc);
        pb.BeginFigure(Pt(0.24f, 0.08f));
        pb.AddLine(Pt(0.78f, 0.26f));
        pb.AddCubicBezier(Pt(0.95f, 0.32f), Pt(0.94f, 0.49f), Pt(0.76f, 0.54f));
        pb.AddQuadraticBezier(Pt(0.60f, 0.58f), Pt(0.55f, 0.72f));
        pb.AddCubicBezier(Pt(0.49f, 0.94f), Pt(0.30f, 0.95f), Pt(0.23f, 0.78f));
        pb.AddLine(Pt(0.06f, 0.25f));
        pb.AddCubicBezier(Pt(0.01f, 0.11f), Pt(0.11f, 0.03f), Pt(0.24f, 0.08f));
        pb.EndFigure(CanvasFigureLoop.Closed);
        return CanvasGeometry.CreatePath(pb);
    }

    static void DrawPointer(CanvasDrawingSession ds, CursorTint tint, bool dark)
    {
        const float ox = 6f, oy = 6f, w = 22f, h = 23f;
        using var geo = PointerGeometry(ds, ox, oy, w, h);

        // Accent glow (r 8, y 4) and a dark contact shadow (r 2.5, y 1.5), both blurred like SwiftUI's .shadow.
        var glow = WithAlpha(tint.Color, dark ? 0.55 : 0.38);
        DrawBlurred(ds, 8f, s => { using var g = geo.Transform(Matrix3x2.CreateTranslation(0f, 4f)); s.FillGeometry(g, glow); });
        var shadow = Color.FromArgb(dark ? (byte)115 : (byte)82, 0, 0, 0);
        DrawBlurred(ds, 2.5f, s => { using var g = geo.Transform(Matrix3x2.CreateTranslation(0f, 1.5f)); s.FillGeometry(g, shadow); });

        var edge = Color.FromArgb(dark ? (byte)158 : (byte)217, 255, 255, 255);
        using var fillBrush = CreateFillBrush(ds, tint, ox, oy, w, h);
        ds.FillGeometry(geo, fillBrush);
        ds.DrawGeometry(geo, edge, 0.75f);
    }

    static void DrawBadge(CanvasDrawingSession ds, string agent, CursorTint tint)
    {
        if (string.IsNullOrWhiteSpace(agent)) return;
        const float bx = 24f, by = 24f, padX = 8f, padY = 3.5f, maxW = 168f;

        using var nameFmt = new CanvasTextFormat
        {
            FontFamily = "Segoe UI Variable Small",
            FontSize = 11f,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            WordWrapping = CanvasWordWrapping.NoWrap,
            TrimmingGranularity = CanvasTextTrimmingGranularity.Character,
        };
        using var nameLayout = new CanvasTextLayout(ds, agent, nameFmt, maxW - padX * 2, 18f);
        var pillW = Math.Min(maxW, Math.Max(36f, (float)nameLayout.LayoutBounds.Width + padX * 2));
        var pillH = (float)nameLayout.LayoutBounds.Height + padY * 2;
        var radius = pillH / 2f;

        // Shadow black 0.28, r 3, y 1.5.
        DrawBlurred(ds, 3f, s => s.FillRoundedRectangle(bx, by + 1.5f, pillW, pillH, radius, radius, Color.FromArgb(72, 0, 0, 0)));
        using var pillBrush = CreateFillBrush(ds, tint, bx, by, pillW, pillH);
        ds.FillRoundedRectangle(bx, by, pillW, pillH, radius, radius, pillBrush);
        ds.DrawRoundedRectangle(bx, by, pillW, pillH, radius, radius, Color.FromArgb(72, 255, 255, 255), 0.6f);
        ds.DrawTextLayout(nameLayout, bx + padX, by + padY - 1f, Color.FromArgb(255, 255, 255, 255));
    }
}
