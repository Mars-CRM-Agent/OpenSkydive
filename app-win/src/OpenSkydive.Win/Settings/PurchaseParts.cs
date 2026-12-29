using System.Numerics;
using Microsoft.Graphics.Canvas;
using Microsoft.Graphics.Canvas.Geometry;
using Microsoft.UI.Composition;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Hosting;
using OpenSkydive.Design.Motion;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.Win.Settings;

/// <summary>The chosen plan (macOS PurchasePlanCard): name, what it is for, the price and what it adds, over the website's glow.</summary>
internal sealed class PurchasePlanCard
{
    // One set of labels for every plan: only their words change, so the icons stay drawn.
    readonly TextBlock name = PurchaseStyle.Label("", 13, PurchaseStyle.Orange, strong: true), purpose = PurchaseStyle.Label("", 19, PurchaseStyle.Text, strong: true);
    readonly TextBlock price = PurchaseStyle.Label("", 36, PurchaseStyle.Text, strong: true), adds = PurchaseStyle.Label("", 12, PurchaseStyle.Muted);
    readonly TextBlock credits = PurchaseStyle.Label("", 13, PurchaseStyle.Text);
    readonly StackPanel details = new() { Padding = new Thickness(20, 14, 20, 26) }, creditsRow;
    public FrameworkElement Element { get; }

    public PurchasePlanCard()
    {
        purpose.Margin = new Thickness(0, 4, 0, 0);
        adds.Margin = new Thickness(26, 0, 0, 0);
        var cost = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6, Margin = new Thickness(0, 4, 0, 0) };
        cost.Children.Add(price);
        cost.Children.Add(new TextBlock { Text = Loc.T("Account_Per30Days"), FontSize = 13, Foreground = PurchaseStyle.Brush(PurchaseStyle.Muted), VerticalAlignment = VerticalAlignment.Bottom, Margin = new Thickness(0, 0, 0, 9) });
        var rows = new StackPanel { Spacing = 5, Margin = new Thickness(0, 6, 0, 0) };
        rows.Children.Add(creditsRow = Row("credits", credits));
        rows.Children.Add(adds);
        rows.Children.Add(Row("model", PurchaseStyle.Label(Loc.T("Account_PlanVision"), 13, PurchaseStyle.Text)));
        rows.Children.Add(Row("memory", PurchaseStyle.Label(Loc.T("Account_PlanMemory"), 13, PurchaseStyle.Text)));
        foreach (var part in new FrameworkElement[] { name, purpose, cost, rows }) details.Children.Add(part);
        var layers = new Grid();
        layers.Children.Add(new PurchaseGlow().Element);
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
        name.Text = plan.Name;
        purpose.Text = plan.Id switch
        {
            "starter" => Loc.T("Account_PurposeStarter"),
            "pro" => Loc.T("Account_PurposePro"),
            "max" => Loc.T("Account_PurposeMax"),
            _ => plan.Features.LastOrDefault() ?? ""
        };
        price.Text = AccountDialogs.Price(plan);
        var gives = plan.Credits ?? 0;
        creditsRow.Visibility = gives > 0 ? Visibility.Visible : Visibility.Collapsed;
        credits.Text = Loc.Format("Account_PlanCredits", AccountDialogs.Credits(gives));
        // The smallest plan adds less than the trial already gave: say so plainly.
        adds.Visibility = gives > 0 && trialCredits is not null ? Visibility.Visible : Visibility.Collapsed;
        adds.Text = Loc.Format(smallest ? "Account_AddsOnly" : "Account_Adds", AccountDialogs.Credits(gives), AccountDialogs.Credits(trialCredits ?? 0));
        adds.Foreground = PurchaseStyle.Brush(smallest ? PurchaseStyle.Orange : PurchaseStyle.Muted);
        if (direction != 0) PurchaseStyle.Settle(details, direction * 16, 0);
    }

    /// <summary>The icons of the website's plan cards (site/pricing.css <c>data-i</c>), the macOS app's files.</summary>
    static StackPanel Row(string file, TextBlock text)
    {
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        row.Children.Add(PurchaseStyle.Picture($"plan-{file}", 18));
        row.Children.Add(text);
        return row;
    }
}

/// <summary>The payment ways as one radio list. One frame marks the chosen way and travels between the rows.</summary>
internal sealed class PurchaseMethods
{
    const double Gap = 8, Half = 212;
    readonly bool beside;
    readonly double rowHeight;
    readonly List<(string Id, Button Row, Border Ring, Border Dot)> rows = [];
    readonly Border frame = new()
    {
        VerticalAlignment = VerticalAlignment.Top, CornerRadius = new CornerRadius(16), IsHitTestVisible = false,
        BorderThickness = new Thickness(1.5), BorderBrush = PurchaseStyle.Brush(PurchaseStyle.Orange), Background = PurchaseStyle.Brush(PurchaseStyle.Alpha(PurchaseStyle.Orange, 0.08))
    };
    public string Selected { get; private set; }
    public FrameworkElement Element { get; }

    /// <param name="dense">Below the trial box: two ways stand side by side without their second line, so both show whole.</param>
    public PurchaseMethods(IReadOnlyList<string> methods, string selected, bool dense)
    {
        Selected = selected;
        beside = dense && methods.Count == 2;
        frame.Height = rowHeight = beside ? 44 : 52;
        if (beside) (frame.Width, frame.HorizontalAlignment) = (Half, HorizontalAlignment.Left);
        var list = new StackPanel { Spacing = Gap, Orientation = beside ? Orientation.Horizontal : Orientation.Vertical };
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
        grid.Children.Add(PurchaseStyle.Picture(file, 30));
        var text = new StackPanel { Spacing = 1, VerticalAlignment = VerticalAlignment.Center };
        text.Children.Add(PurchaseStyle.Label(name, 13, PurchaseStyle.Text, strong: true));
        if (!beside) text.Children.Add(PurchaseStyle.Label(detail, 11, PurchaseStyle.Muted));
        Grid.SetColumn(text, 1);
        grid.Children.Add(text);
        var dot = new Border { Width = 9, Height = 9, CornerRadius = new CornerRadius(4.5), Background = PurchaseStyle.Brush(PurchaseStyle.Orange), HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        var ring = new Border { Width = 18, Height = 18, CornerRadius = new CornerRadius(9), BorderThickness = new Thickness(1.5), BorderBrush = PurchaseStyle.Brush(PurchaseStyle.Alpha(PurchaseStyle.Muted, 0.75)), VerticalAlignment = VerticalAlignment.Center, Child = dot };
        Grid.SetColumn(ring, 2);
        grid.Children.Add(ring);
        var row = PurchaseStyle.Bare(grid, PurchaseStyle.Brush(PurchaseStyle.Chip), 16, () => { Selected = id; Mark(animated: true); });
        row.Height = rowHeight;
        if (beside) row.Width = Half;
        AutomationProperties.SetName(row, name);
        AutomationProperties.SetAutomationId(row, $"pay-{id}");
        rows.Add((id, row, ring, dot));
        return row;
    }

    void Mark(bool animated)
    {
        var index = Math.Max(0, rows.FindIndex(r => r.Id == Selected));
        var at = beside ? new Vector3((float)(index * (Half + Gap)), 0, 0) : new Vector3(0, (float)(index * (rowHeight + Gap)), 0);
        if (animated) SkydiveMotion.Translate(frame, at, PurchaseStyle.Move()); else SkydiveMotion.Place(frame, at);
        foreach (var (id, row, ring, dot) in rows)
        {
            var on = id == Selected;
            AutomationProperties.SetItemStatus(row, on ? "selected" : "");
            ring.BorderBrush = PurchaseStyle.Brush(on ? PurchaseStyle.Orange : PurchaseStyle.Alpha(PurchaseStyle.Muted, 0.75));
            SkydiveMotion.VisualOf(dot).CenterPoint = new Vector3(4.5f, 4.5f, 0);
            foreach (var axis in new[] { "Scale.X", "Scale.Y" })
                SkydiveMotion.Animate(dot, axis, on ? 1 : 0, animated ? PurchaseStyle.Move() : PurchaseStyle.Move(0.001f));
        }
    }
}

/// <summary>
/// After checkout opened in the browser (macOS PurchaseResult): a turning ring while the service watches the order, a
/// check that draws itself once it is paid, a cross once the order expired. One view for all three, so the change happens in place.
/// </summary>
internal sealed class PurchaseResult
{
    internal enum Kind { Waiting, Paid, Expired }

    readonly Border host = new() { Width = 64, Height = 64, HorizontalAlignment = HorizontalAlignment.Center };
    // Two lines, so the ring stays while the words change.
    readonly TextBlock label = PurchaseStyle.Label("", 17, PurchaseStyle.Text, strong: true);
    public FrameworkElement Element { get; }

    public PurchaseResult(string waiting)
    {
        label.Text = waiting;
        label.MinHeight = 48;
        label.TextAlignment = TextAlignment.Center;
        AutomationProperties.SetAutomationId(label, "purchase-result");
        var column = new StackPanel { Spacing = 18, VerticalAlignment = VerticalAlignment.Center };
        column.Children.Add(host);
        column.Children.Add(label);
        Element = column;
        var layers = SkydiveMotion.VisualOf(host).Compositor.CreateContainerVisual();
        layers.Size = new Vector2(64);
        layers.Children.InsertAtTop(Arc(host, 64, 3.5f, PurchaseStyle.Orange));
        ElementCompositionPreview.SetElementChildVisual(host, layers);
    }

    /// <summary>The order's end: the ring closes over the turning arc, which leaves under it, and the words change.</summary>
    public void Settle(Kind kind, string title)
    {
        label.Text = title;
        PurchaseStyle.Settle(label);
        var layers = (ContainerVisual)ElementCompositionPreview.GetElementChildVisual(host);
        var arc = layers.Children.First();
        layers.Children.InsertAtTop(Outcome(kind));
        if (!SkydiveMotion.Enabled) { layers.Children.Remove(arc); return; }
        var fade = arc.Compositor.CreateScalarKeyFrameAnimation();
        fade.InsertKeyFrame(1, 0);
        fade.Duration = TimeSpan.FromSeconds(0.2);
        fade.DelayTime = TimeSpan.FromSeconds(0.12);
        arc.StartAnimation("Opacity", fade);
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

    ShapeVisual Outcome(Kind kind)
    {
        var compositor = SkydiveMotion.VisualOf(host).Compositor;
        var shapes = compositor.CreateShapeVisual();
        shapes.Size = new Vector2(64);
        var ink = compositor.CreateColorBrush(kind == Kind.Paid ? PurchaseStyle.Done : PurchaseStyle.Danger);
        var ring = compositor.CreateEllipseGeometry();
        ring.Center = new Vector2(32);
        ring.Radius = new Vector2(30);
        shapes.Shapes.Add(Stroke(compositor, ring, ink));
        var mark = compositor.CreatePathGeometry(new CompositionPath(Mark(kind == Kind.Expired)));
        shapes.Shapes.Add(Stroke(compositor, mark, ink));
        if (!SkydiveMotion.Enabled) return shapes;
        Trace(ring, 0.56f, 0);
        Trace(mark, 0.36f, 0.3f);
        return shapes;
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
