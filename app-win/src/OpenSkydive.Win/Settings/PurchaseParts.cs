using System.Numerics;
using Microsoft.Graphics.Canvas;
using Microsoft.Graphics.Canvas.Geometry;
using Microsoft.UI.Composition;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Hosting;
using Microsoft.UI.Xaml.Media.Imaging;
using OpenSkydive.Design.Motion;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.Win.Settings;

/// <summary>The chosen plan (macOS PurchasePlanCard): name, what it is for, the price and what it adds, over the website's glow.</summary>
internal sealed class PurchasePlanCard
{
    readonly Grid details = new() { Padding = new Thickness(20, 16, 20, 38) };
    public PurchaseGlow Glow { get; } = new();
    public FrameworkElement Element { get; }

    public PurchasePlanCard()
    {
        var layers = new Grid();
        layers.Children.Add(Glow.Element);
        layers.Children.Add(details);
        Element = new Border
        {
            Background = PurchaseStyle.Brush(PurchaseStyle.Panel), CornerRadius = new CornerRadius(22), BorderThickness = new Thickness(1),
            BorderBrush = PurchaseStyle.Brush(PurchaseStyle.Alpha(PurchaseStyle.Orange, 0.6)), Child = layers
        };
    }

    /// <param name="direction">Which side the new plan comes from: 1 from the right, -1 from the left, 0 without motion.</param>
    public void Show(AccountPlan plan, double? trialCredits, bool smallest, int direction)
    {
        var column = Details(plan, trialCredits, smallest);
        details.Children.Clear();
        details.Children.Add(column);
        if (direction == 0) return;
        SkydiveMotion.Enter(column, PurchaseStyle.Enter, 0, direction * 24);
        SkydiveMotion.Enter(Glow.Element, PurchaseStyle.Enter, 0);
    }

    static StackPanel Details(AccountPlan plan, double? trialCredits, bool smallest)
    {
        var purpose = plan.Id switch
        {
            "starter" => Loc.T("Account_PurposeStarter"),
            "pro" => Loc.T("Account_PurposePro"),
            "max" => Loc.T("Account_PurposeMax"),
            _ => plan.Features.LastOrDefault()
        };
        var column = new StackPanel();
        column.Children.Add(PurchaseStyle.Label(plan.Name, 13, PurchaseStyle.Orange, strong: true));
        if (purpose is not null) column.Children.Add(Spaced(PurchaseStyle.Label(purpose, 19, PurchaseStyle.Text, strong: true), 6));
        var price = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6, Margin = new Thickness(0, 8, 0, 0) };
        price.Children.Add(PurchaseStyle.Label(AccountDialogs.Price(plan), 38, PurchaseStyle.Text, strong: true));
        price.Children.Add(new TextBlock { Text = Loc.T("Account_Per30Days"), FontSize = 13, Foreground = PurchaseStyle.Brush(PurchaseStyle.Muted), VerticalAlignment = VerticalAlignment.Bottom, Margin = new Thickness(0, 0, 0, 9) });
        column.Children.Add(price);
        var rows = new StackPanel { Spacing = 7, Margin = new Thickness(0, 10, 0, 0) };
        if (plan.Credits is > 0 and var credits)
        {
            rows.Children.Add(Row("\uE8C7", Loc.Format("Account_PlanCredits", AccountDialogs.Credits(credits))));
            if (trialCredits is { } have)
            {
                // The smallest plan adds less than the trial already gave: say so plainly.
                var adds = PurchaseStyle.Label(Loc.Format(smallest ? "Account_AddsOnly" : "Account_Adds", AccountDialogs.Credits(credits), AccountDialogs.Credits(have)), 12, smallest ? PurchaseStyle.Orange : PurchaseStyle.Muted);
                adds.Margin = new Thickness(26, 0, 0, 0);
                rows.Children.Add(adds);
            }
        }
        rows.Children.Add(Row("\uE7B3", Loc.T("Account_PlanVision")));
        rows.Children.Add(Row("\uE81C", Loc.T("Account_PlanMemory")));
        column.Children.Add(rows);
        return column;
    }

    static FrameworkElement Spaced(FrameworkElement element, double top) { element.Margin = new Thickness(0, top, 0, 0); return element; }

    static StackPanel Row(string glyph, string text)
    {
        var icon = PurchaseStyle.Icon(glyph, 14, PurchaseStyle.Orange);
        icon.Width = 18;
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        row.Children.Add(icon);
        row.Children.Add(PurchaseStyle.Label(text, 13, PurchaseStyle.Text));
        return row;
    }
}

/// <summary>The payment ways as one radio list. One frame marks the chosen way and travels between the rows.</summary>
internal sealed class PurchaseMethods
{
    const double RowHeight = 56, Gap = 8;
    readonly List<(string Id, Button Row, Border Ring, Border Dot)> rows = [];
    readonly Border frame = new()
    {
        Height = RowHeight, VerticalAlignment = VerticalAlignment.Top, CornerRadius = new CornerRadius(16), IsHitTestVisible = false,
        BorderThickness = new Thickness(1.5), BorderBrush = PurchaseStyle.Brush(PurchaseStyle.Orange), Background = PurchaseStyle.Brush(PurchaseStyle.Alpha(PurchaseStyle.Orange, 0.08))
    };
    public string Selected { get; private set; }
    public FrameworkElement Element { get; }

    public PurchaseMethods(IReadOnlyList<string> methods, string selected)
    {
        Selected = selected;
        var list = new StackPanel { Spacing = Gap };
        foreach (var id in methods) list.Children.Add(MakeRow(id));
        var stack = new Grid();
        stack.Children.Add(list);
        stack.Children.Add(frame);
        AutomationProperties.SetName(stack, Loc.T("Account_PayMethod"));
        Element = stack;
        Mark(animated: false);
    }

    Button MakeRow(string id)
    {
        var (name, detail, file) = id switch
        {
            "wechat_pay" => (Loc.T("Account_WeChatPay"), Loc.T("Account_WeChatPayDetail"), "wechat"),
            "alipay" => (Loc.T("Account_Alipay"), Loc.T("Account_AlipayDetail"), "alipay"),
            _ => (Loc.T("Account_Card"), Loc.T("Account_CardDetail"), "card")
        };
        var grid = new Grid { ColumnSpacing = 12, Padding = new Thickness(14, 0, 14, 0) };
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        // The logos of Mars CRM's order confirmation page, the macOS app's files.
        var logo = new Uri(Path.Combine(AppContext.BaseDirectory, "Assets", "Payment", file + ".svg"));
        grid.Children.Add(new Image { Width = 30, Height = 30, Source = new SvgImageSource(logo) { RasterizePixelWidth = 90, RasterizePixelHeight = 90 } });
        var text = new StackPanel { Spacing = 1, VerticalAlignment = VerticalAlignment.Center };
        text.Children.Add(PurchaseStyle.Label(name, 13, PurchaseStyle.Text, strong: true));
        text.Children.Add(PurchaseStyle.Label(detail, 11, PurchaseStyle.Muted));
        Grid.SetColumn(text, 1);
        grid.Children.Add(text);
        var dot = new Border { Width = 9, Height = 9, CornerRadius = new CornerRadius(4.5), Background = PurchaseStyle.Brush(PurchaseStyle.Orange), HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        var ring = new Border { Width = 18, Height = 18, CornerRadius = new CornerRadius(9), BorderThickness = new Thickness(1.5), BorderBrush = PurchaseStyle.Brush(PurchaseStyle.Alpha(PurchaseStyle.Muted, 0.5)), VerticalAlignment = VerticalAlignment.Center, Child = dot };
        Grid.SetColumn(ring, 2);
        grid.Children.Add(ring);
        var row = PurchaseStyle.Bare(grid, PurchaseStyle.Brush(PurchaseStyle.Chip), 16, () => { Selected = id; Mark(animated: true); });
        row.Height = RowHeight;
        AutomationProperties.SetName(row, name);
        AutomationProperties.SetAutomationId(row, $"pay-{id}");
        rows.Add((id, row, ring, dot));
        return row;
    }

    void Mark(bool animated)
    {
        var index = Math.Max(0, rows.FindIndex(r => r.Id == Selected));
        var at = new Vector3(0, (float)(index * (RowHeight + Gap)), 0);
        if (animated) SkydiveMotion.Translate(frame, at, PurchaseStyle.Move()); else SkydiveMotion.Place(frame, at);
        foreach (var (id, row, ring, dot) in rows)
        {
            var on = id == Selected;
            AutomationProperties.SetItemStatus(row, on ? "selected" : "");
            ring.BorderBrush = PurchaseStyle.Brush(on ? PurchaseStyle.Orange : PurchaseStyle.Alpha(PurchaseStyle.Muted, 0.5));
            SkydiveMotion.VisualOf(dot).CenterPoint = new Vector3(4.5f, 4.5f, 0);
            foreach (var axis in new[] { "Scale.X", "Scale.Y" })
                SkydiveMotion.Animate(dot, axis, on ? 1 : 0, animated ? PurchaseStyle.Move() : PurchaseStyle.Move(0.001f));
        }
    }
}

/// <summary>
/// After checkout opened in the browser (macOS PurchaseResult): a turning ring while the service watches the order, a
/// check that draws itself once it is paid, a cross once the order expired.
/// </summary>
internal static class PurchaseResult
{
    internal enum Kind { Waiting, Paid, Expired }

    public static FrameworkElement Build(Kind kind, string title)
    {
        var host = new Border { Width = 64, Height = 64, HorizontalAlignment = HorizontalAlignment.Center };
        Draw(host, kind);
        var label = PurchaseStyle.Label(title, 17, PurchaseStyle.Text, strong: true);
        label.TextAlignment = TextAlignment.Center;
        AutomationProperties.SetAutomationId(label, "purchase-result");
        var column = new StackPanel { Spacing = 18, Padding = new Thickness(0, 40, 0, 40) };
        column.Children.Add(host);
        column.Children.Add(label);
        return column;
    }

    /// <summary>The turning ring of a wait. Still while motion is off.</summary>
    public static ShapeVisual Arc(UIElement host, float size, float thickness, Color colour)
    {
        var compositor = SkydiveMotion.VisualOf(host).Compositor;
        var shapes = compositor.CreateShapeVisual();
        shapes.Size = new Vector2(size);
        shapes.CenterPoint = new Vector3(size / 2, size / 2, 0);
        var ring = compositor.CreateEllipseGeometry();
        ring.Center = new Vector2(size / 2);
        ring.Radius = new Vector2((size - thickness) / 2);
        ring.TrimEnd = 0.28f;
        shapes.Shapes.Add(Stroke(compositor, ring, compositor.CreateColorBrush(colour), thickness));
        if (!SkydiveMotion.Enabled) return shapes;
        var turn = compositor.CreateScalarKeyFrameAnimation();
        turn.InsertKeyFrame(1, 360, compositor.CreateLinearEasingFunction());
        turn.Duration = TimeSpan.FromSeconds(1);
        turn.IterationBehavior = AnimationIterationBehavior.Forever;
        shapes.StartAnimation("RotationAngleInDegrees", turn);
        return shapes;
    }

    static void Draw(UIElement host, Kind kind)
    {
        if (kind == Kind.Waiting) { ElementCompositionPreview.SetElementChildVisual(host, Arc(host, 64, 3.5f, PurchaseStyle.Orange)); return; }
        var compositor = SkydiveMotion.VisualOf(host).Compositor;
        var shapes = compositor.CreateShapeVisual();
        shapes.Size = new Vector2(64);
        var ink = compositor.CreateColorBrush(kind == Kind.Paid ? PurchaseStyle.Done : PurchaseStyle.Danger);
        var ring = compositor.CreateEllipseGeometry();
        ring.Center = new Vector2(32);
        ring.Radius = new Vector2(30);
        shapes.Shapes.Add(Stroke(compositor, ring, ink));
        ElementCompositionPreview.SetElementChildVisual(host, shapes);
        var mark = compositor.CreatePathGeometry(new CompositionPath(Mark(kind == Kind.Expired)));
        shapes.Shapes.Add(Stroke(compositor, mark, ink));
        if (!SkydiveMotion.Enabled) return;
        Trace(ring, 0.56f, 0);
        Trace(mark, 0.36f, 0.36f);
    }

    static CompositionSpriteShape Stroke(Compositor compositor, CompositionGeometry geometry, CompositionBrush ink, float thickness = 3.5f)
    {
        var shape = compositor.CreateSpriteShape(geometry);
        shape.StrokeBrush = ink;
        shape.StrokeThickness = thickness;
        shape.StrokeStartCap = shape.StrokeEndCap = CompositionStrokeCap.Round;
        shape.StrokeLineJoin = CompositionStrokeLineJoin.Round;
        return shape;
    }

    static void Trace(CompositionGeometry geometry, float seconds, float delay)
    {
        geometry.TrimEnd = 0;
        var frames = geometry.Compositor.CreateScalarKeyFrameAnimation();
        frames.InsertKeyFrame(1, 1, geometry.Compositor.CreateCubicBezierEasingFunction(new(0.32f, 0.72f), new(0, 1)));
        frames.Duration = TimeSpan.FromSeconds(seconds);
        frames.DelayTime = TimeSpan.FromSeconds(delay);
        geometry.StartAnimation("TrimEnd", frames);
    }

    static CanvasGeometry Mark(bool cross)
    {
        using var path = new CanvasPathBuilder(CanvasDevice.GetSharedDevice());
        void Line(params Vector2[] points)
        {
            path.BeginFigure(points[0]);
            foreach (var p in points.Skip(1)) path.AddLine(p);
            path.EndFigure(CanvasFigureLoop.Open);
        }
        if (cross) { Line(new(23, 23), new(41, 41)); Line(new(41, 23), new(23, 41)); }
        else Line(new(20, 33.5f), new(28.5f, 42), new(45, 24.5f));
        return CanvasGeometry.CreatePath(path);
    }
}
