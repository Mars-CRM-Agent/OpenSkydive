using System.Numerics;
using Microsoft.Graphics.Canvas;
using Microsoft.Graphics.Canvas.Geometry;
using Microsoft.UI.Composition;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Hosting;
using OpenSkydive.Design.Glass;
using Windows.Foundation;
using Windows.UI;

namespace OpenSkydive.CommandBar;

/// <summary>
/// One piece of dark glass drawn as the union of a capsule, a card and the liquid neck between them, the shape
/// macOS GlassEffectContainer draws while a GlassDropdown card grows out of its capsule. A single fill keeps the
/// overlap from doubling the tint, and the rim runs round the outside of the union only. It sits under the status
/// row, so the capsule's label stays on top; coordinates are the host's (the status layer's) DIPs.
/// </summary>
sealed class GlassBlob
{
    const float Pad = 120;
    public readonly Canvas Host = new() { IsHitTestVisible = false, HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Top };
    readonly ShapeVisual visual;
    readonly CompositionSpriteShape shape;
    readonly CompositionColorBrush fillBrush;
    readonly CompositionLinearGradientBrush rim;
    readonly Compositor compositor;

    public GlassBlob()
    {
        compositor = ElementCompositionPreview.GetElementVisual(Host).Compositor;
        visual = compositor.CreateShapeVisual();
        visual.Offset = new Vector3(-Pad, -Pad, 0);
        shape = compositor.CreateSpriteShape();
        fillBrush = compositor.CreateColorBrush(LiquidGlass.Enabled ? LiquidGlass.BlobTint : HudGlass.Tint);
        shape.FillBrush = fillBrush;
        rim = compositor.CreateLinearGradientBrush();
        rim.MappingMode = CompositionMappingMode.Absolute;
        foreach (var (color, offset) in GlassBrushes.DarkRimStops)
            rim.ColorStops.Add(compositor.CreateColorGradientStop((float)offset, color));
        shape.StrokeBrush = rim;
        shape.StrokeThickness = (float)GlassBrushes.DarkRimWidth;
        visual.Shapes.Add(shape);
        visual.IsVisible = false;
        ElementCompositionPreview.SetElementChildVisual(Host, visual);
    }

    public void Hide() => visual.IsVisible = false;

    /// <summary>Draws capsule ∪ neck ∪ card. <paramref name="neck"/> 0…1 is how wide the neck still is at its waist.</summary>
    public void Show(Rect capsule, Rect card, float cardRadius, float neck)
    {
        fillBrush.Color = LiquidGlass.Enabled ? LiquidGlass.BlobTint : HudGlass.Tint;
        var device = CanvasDevice.GetSharedDevice();
        var p = new Vector2(Pad, Pad);
        var cap = CanvasGeometry.CreateRoundedRectangle(device, (float)capsule.X + Pad, (float)capsule.Y + Pad,
            (float)capsule.Width, (float)capsule.Height, (float)capsule.Height / 2, (float)capsule.Height / 2);
        var body = CanvasGeometry.CreateRoundedRectangle(device, (float)card.X + Pad, (float)card.Y + Pad,
            (float)card.Width, (float)card.Height, cardRadius, cardRadius);
        var union = cap.CombineWith(body, Matrix3x2.Identity, CanvasGeometryCombine.Union);
        if (neck > 0.01f && Neck(device, capsule, card, neck, p) is { } bridge)
            union = union.CombineWith(bridge, Matrix3x2.Identity, CanvasGeometryCombine.Union);

        var top = (float)Math.Min(capsule.Y, card.Y) + Pad;
        var bottom = (float)Math.Max(capsule.Bottom, card.Bottom) + Pad;
        rim.StartPoint = new Vector2(0, top);
        rim.EndPoint = new Vector2(0, Math.Max(top + 1, bottom));
        shape.Geometry = compositor.CreatePathGeometry(new CompositionPath(union));
        visual.Size = new Vector2((float)Math.Max(capsule.Right, card.Right) + 2 * Pad, bottom + Pad);
        visual.IsVisible = true;
    }

    /// <summary>
    /// The bridge from the capsule's flat bottom to the card's flat top over the width they share: straight ends,
    /// sides pulled in to <paramref name="waist"/> of the half width at the middle, so it pinches as they part.
    /// </summary>
    static CanvasGeometry? Neck(CanvasDevice device, Rect capsule, Rect card, float waist, Vector2 p)
    {
        var r = (float)capsule.Height / 2;
        var left = (float)Math.Max(capsule.X + r, card.X + 18);
        var right = (float)Math.Min(capsule.Right - r, card.Right - 18);
        var y0 = (float)capsule.Bottom - 2;
        var y1 = (float)card.Y + 2;
        if (right - left < 4 || y1 <= y0) return null;
        var cx = (left + right) / 2;
        var half = (right - left) / 2;
        var mid = (y0 + y1) / 2;
        var inner = half * waist;
        using var path = new CanvasPathBuilder(device);
        path.BeginFigure(cx - half + p.X, y0 + p.Y);
        path.AddLine(cx + half + p.X, y0 + p.Y);
        path.AddCubicBezier(new Vector2(cx + half + p.X, mid + p.Y), new Vector2(cx + inner + p.X, mid + p.Y - (y1 - y0) * 0.15f),
            new Vector2(cx + inner + p.X, mid + p.Y));
        path.AddCubicBezier(new Vector2(cx + inner + p.X, mid + p.Y + (y1 - y0) * 0.15f), new Vector2(cx + half + p.X, mid + p.Y),
            new Vector2(cx + half + p.X, y1 + p.Y));
        path.AddLine(cx - half + p.X, y1 + p.Y);
        path.AddCubicBezier(new Vector2(cx - half + p.X, mid + p.Y), new Vector2(cx - inner + p.X, mid + p.Y + (y1 - y0) * 0.15f),
            new Vector2(cx - inner + p.X, mid + p.Y));
        path.AddCubicBezier(new Vector2(cx - inner + p.X, mid + p.Y - (y1 - y0) * 0.15f), new Vector2(cx - half + p.X, mid + p.Y),
            new Vector2(cx - half + p.X, y0 + p.Y));
        path.EndFigure(CanvasFigureLoop.Closed);
        return CanvasGeometry.CreatePath(path);
    }
}
