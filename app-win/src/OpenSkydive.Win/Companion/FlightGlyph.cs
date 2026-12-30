using System.Numerics;
using Microsoft.Graphics.Canvas;
using Microsoft.Graphics.Canvas.Geometry;
using Microsoft.UI;

namespace OpenSkydive.Companion;

// Use the badge's exact pointer silhouette for the unlabelled part of a departure.
internal static class FlightGlyph
{
    const float Scale = 72f / 256;
    internal const float Tip = 101 * Scale;

    internal static CanvasGeometry Outline(CanvasDevice? device = null)
    {
        Vector2 P(float x, float y) => new Vector2(x, y) * Scale;
        using var path = new CanvasPathBuilder(device);
        path.BeginFigure(P(150, 110));
        path.AddLine(P(114, 98));
        path.AddCubicBezier(P(104, 95), P(95, 104), P(98, 114));
        path.AddLine(P(110, 150));
        path.AddCubicBezier(P(114, 162), P(130, 161), P(133, 149));
        path.AddCubicBezier(P(136, 137), P(137, 136), P(149, 133));
        path.AddCubicBezier(P(161, 130), P(162, 114), P(150, 110));
        path.EndFigure(CanvasFigureLoop.Closed);
        return CanvasGeometry.CreatePath(path);
    }

    // Draw all tints in one pass. Align the rows to physical pixels even at fractional HUD scales.
    internal static Dictionary<CursorTint, AgentCursorWindow.Bitmap> RenderPalette(uint dpi)
    {
        CursorTint[] palette = [.. CursorTint.SolidTints, CursorTint.Rainbow];
        var scale = dpi / 96f;
        var side = (int)Math.Ceiling(40 * scale);
        var device = CanvasDevice.GetSharedDevice();
        using var surface = new CanvasRenderTarget(device, side, side * palette.Length, 96);
        using var outline = Outline(device);
        var bounds = outline.ComputeBounds();
        using (var ds = surface.CreateDrawingSession())
        {
            ds.Clear(Colors.Transparent);
            var origin = Matrix3x2.CreateTranslation(new Vector2(AgentCursorWindow.FlightInset - Tip))
                * Matrix3x2.CreateScale(scale);
            for (var i = 0; i < palette.Length; i++)
            {
                ds.Transform = origin * Matrix3x2.CreateTranslation(0, i * side);
                using var fill = AgentCursorRenderer.CreateFillBrush(ds, palette[i],
                    (float)bounds.X, (float)bounds.Y, (float)bounds.Width, (float)bounds.Height);
                ds.DrawGeometry(outline, Windows.UI.Color.FromArgb(86, 0, 0, 0), 1.6f);
                ds.FillGeometry(outline, fill);
                ds.DrawGeometry(outline, Windows.UI.Color.FromArgb(185, 255, 255, 255), .75f);
            }
        }
        var pixels = surface.GetPixelBytes();
        var stride = side * side * 4;
        var images = new Dictionary<CursorTint, AgentCursorWindow.Bitmap>(palette.Length);
        for (var i = 0; i < palette.Length; i++)
            images[palette[i]] = new(dpi, pixels.AsSpan(i * stride, stride).ToArray(), side, side);
        return images;
    }
}
