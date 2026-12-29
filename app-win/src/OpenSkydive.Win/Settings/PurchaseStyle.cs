using System.Numerics;
using Microsoft.UI.Composition;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Hosting;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Animation;
using Microsoft.UI.Xaml.Media.Imaging;
using OpenSkydive.Design.Motion;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.Win.Settings;

/// <summary>
/// The look and motion of the purchase page, as the macOS PurchaseStyle.swift: the website's pricing colours
/// (site/style.css, site/pricing.css) in dark, as every settings window here, and the web purchase page's curves.
/// SkydiveMotion turns the motion off with Windows Animation Effects.
/// </summary>
internal static class PurchaseStyle
{
    public static readonly Color Amber = WindowChrome.Hex(0xEAB308), Orange = WindowChrome.Hex(0xFF7A2F);
    public static readonly Color Stage = WindowChrome.Hex(0x0B0B0C), Panel = WindowChrome.Hex(0x141416);
    public static readonly Color Text = WindowChrome.Hex(0xF4F2F0), Muted = WindowChrome.Hex(0xA3A0A6);
    public static readonly Color Danger = WindowChrome.Hex(0xFF6B61), Done = WindowChrome.Hex(0x3CCF7F);
    public static readonly Color Line = Alpha(Microsoft.UI.Colors.White, 0.09), Chip = Alpha(Microsoft.UI.Colors.White, 0.08), ChipOn = Alpha(Microsoft.UI.Colors.White, 0.14);

    /// <summary>Content that enters: 360 ms, the Mars CRM sheet curve.</summary>
    public static readonly MotionSpec Enter = MotionSpec.Curve(0.22f, 1, 0.36f, 1, 0.36f);
    /// <summary>Content that leaves before the next comes in.</summary>
    public static readonly MotionSpec Leave = MotionSpec.EaseOut(0.12f);
    /// <summary>A choice that moves between places: 280 ms, the tab indicator's curve.</summary>
    public static MotionSpec Move(float seconds = 0.28f) => MotionSpec.Curve(0.32f, 0.72f, 0, 1, seconds);

    public static Color Alpha(Color c, double a) => Color.FromArgb((byte)Math.Round(a * 255), c.R, c.G, c.B);
    public static SolidColorBrush Brush(Color c) => new(c);

    public static TextBlock Label(string text, double size, Color colour, bool strong = false) => new()
    {
        Text = text, FontSize = size, Foreground = Brush(colour), TextWrapping = TextWrapping.Wrap,
        FontWeight = strong ? FontWeights.SemiBold : FontWeights.Normal
    };

    public static FontIcon Icon(string glyph, double size, Color colour) => new()
    {
        Glyph = glyph, FontSize = size, Foreground = Brush(colour), FontFamily = new FontFamily("Segoe Fluent Icons, Segoe MDL2 Assets")
    };

    /// <summary>One of the page's vector files, shared with the macOS app (app/Resources/Payment).</summary>
    public static Image Picture(string file, double size) => new()
    {
        Width = size, Height = size, VerticalAlignment = VerticalAlignment.Center,
        Source = new SvgImageSource(new Uri(Path.Combine(AppContext.BaseDirectory, "Assets", "Payment", file + ".svg"))) { RasterizePixelWidth = size * 3, RasterizePixelHeight = size * 3 }
    };

    /// <summary>A button whose fill stays the same in every state; pressing scales it a little.</summary>
    public static Button Bare(UIElement content, Brush fill, double radius, Action onClick)
    {
        var button = new Button
        {
            Content = content, Background = fill, BorderThickness = new Thickness(0), Padding = new Thickness(0), CornerRadius = new CornerRadius(radius),
            HorizontalAlignment = HorizontalAlignment.Stretch, HorizontalContentAlignment = HorizontalAlignment.Stretch, VerticalContentAlignment = VerticalAlignment.Stretch
        };
        foreach (var state in new[] { "PointerOver", "Pressed", "Disabled" }) button.Resources[$"ButtonBackground{state}"] = fill;
        SkydiveMotion.AttachPress(button, 0.985f);
        button.Click += (_, _) => onClick();
        return button;
    }

    /// <summary>
    /// New words in the same place: they replace the old ones at once and settle from a third of their ink, so no frame
    /// shows both or neither (macOS purchaseRefresh).
    /// </summary>
    public static void Settle(UIElement element, float offsetX = 0, float offsetY = 6)
    {
        if (!SkydiveMotion.Enabled) return;
        SkydiveMotion.Place(element, new Vector3(offsetX, offsetY, 0));
        SkydiveMotion.VisualOf(element).Opacity = 0.35f;
        SkydiveMotion.Animate(element, "Opacity", 1, Move());
        SkydiveMotion.Translate(element, Vector3.Zero, Move());
    }

    /// <summary>The old content fades out, then the new one fades in.</summary>
    public static async Task Turn(UIElement element, Action change)
    {
        if (!SkydiveMotion.Enabled) { change(); return; }
        SkydiveMotion.Animate(element, "Opacity", 0, Leave);
        await Task.Delay(TimeSpan.FromSeconds(Leave.Duration));
        change();
        SkydiveMotion.Animate(element, "Opacity", 1, Enter);
    }

    /// <summary>Opens or closes the room of a line: its height moves, so the page around it slides instead of jumping.</summary>
    public static void Reveal(FrameworkElement element, double from, double to)
    {
        if (!SkydiveMotion.Enabled || !element.IsLoaded) { element.Height = to; element.Opacity = to > 0 ? 1 : 0; return; }
        var story = new Storyboard();
        void Add(string property, double start, double end)
        {
            var move = new DoubleAnimation { From = start, To = end, Duration = TimeSpan.FromSeconds(0.28), EnableDependentAnimation = true, EasingFunction = new QuarticEase { EasingMode = EasingMode.EaseOut } };
            Storyboard.SetTarget(move, element);
            Storyboard.SetTargetProperty(move, property);
            story.Children.Add(move);
        }
        Add("Height", from, to);
        Add("Opacity", from > 0 ? 1 : 0, to > 0 ? 1 : 0);
        story.Begin();
    }

    /// <summary>Fades a section in from 12 px below, <paramref name="order"/> steps of 60 ms after the page opens.</summary>
    public static async void Rise(UIElement element, int order)
    {
        if (!SkydiveMotion.Enabled) return;
        SkydiveMotion.VisualOf(element).Opacity = 0;
        await Task.Delay(order * 60);
        SkydiveMotion.Enter(element, Enter);
    }
}

/// <summary>The page's one main button: the website's amber-to-orange pill. Quiet is the second choice beside the free trial.</summary>
internal sealed class PurchaseButton
{
    readonly TextBlock label;
    // Drawn here: the WinUI ProgressRing ends the process when the page fades in (no other window uses one).
    readonly Border ring = new() { Width = 16, Height = 16, VerticalAlignment = VerticalAlignment.Center, Visibility = Visibility.Collapsed };
    readonly Border face = new() { CornerRadius = new CornerRadius(22) };
    public Button Element { get; }

    public PurchaseButton(string title, bool quiet, Action onClick, string? id = null)
    {
        label = PurchaseStyle.Label(title, 15, Microsoft.UI.Colors.White, strong: true);
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        row.Children.Add(ring);
        row.Children.Add(label);
        face.Child = row;
        Quiet(quiet);
        Element = PurchaseStyle.Bare(face, PurchaseStyle.Brush(Microsoft.UI.Colors.Transparent), 22, onClick);
        Element.Height = 44;
        AutomationProperties.SetName(Element, title);
        if (id is not null) AutomationProperties.SetAutomationId(Element, id);
    }

    /// <summary>Quiet is the second choice beside the free trial.</summary>
    public void Quiet(bool quiet) => face.Background = quiet ? PurchaseStyle.Brush(PurchaseStyle.Chip) : new LinearGradientBrush
    {
        StartPoint = new(0, 0.5), EndPoint = new(1, 0.5),
        GradientStops = { new GradientStop { Color = PurchaseStyle.Amber, Offset = 0 }, new GradientStop { Color = PurchaseStyle.Orange, Offset = 1 } }
    };

    public void Set(string title, bool enabled, bool busy = false)
    {
        Element.IsEnabled = enabled;
        Element.Opacity = enabled || busy ? 1 : 0.5;
        ElementCompositionPreview.SetElementChildVisual(ring, busy ? PurchaseResult.Arc(ring, 16, 2, Microsoft.UI.Colors.White) : null);
        ring.Visibility = busy ? Visibility.Visible : Visibility.Collapsed;
        if (label.Text == title) return;
        label.Text = title;
        AutomationProperties.SetName(Element, title);
        PurchaseStyle.Settle(label);
    }
}

/// <summary>The plan rail. The indicator's leading edge arrives first and the trailing edge follows (Mars CRM's tabs).</summary>
internal sealed class PurchaseTabs
{
    readonly List<(Button Button, TextBlock Label)> tabs = [];
    readonly Border pill = new() { Background = PurchaseStyle.Brush(PurchaseStyle.ChipOn), IsHitTestVisible = false };
    RectangleClip? clip;
    int index;
    public FrameworkElement Element { get; }

    public PurchaseTabs(IReadOnlyList<AccountPlan> plans, int selected, Action<int> onSelect)
    {
        index = selected;
        var row = new Grid();
        for (var i = 0; i < plans.Count; i++)
        {
            var at = i;
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            var label = PurchaseStyle.Label(plans[i].Name, 13, PurchaseStyle.Muted, strong: true);
            label.HorizontalAlignment = HorizontalAlignment.Center;
            label.VerticalAlignment = VerticalAlignment.Center;
            var tab = PurchaseStyle.Bare(label, PurchaseStyle.Brush(Microsoft.UI.Colors.Transparent), 16, () => onSelect(at));
            tab.VerticalAlignment = VerticalAlignment.Stretch;
            AutomationProperties.SetName(tab, plans[i].Name);
            AutomationProperties.SetAutomationId(tab, $"plan-{plans[i].Id}");
            Grid.SetColumn(tab, i);
            row.Children.Add(tab);
            tabs.Add((tab, label));
        }
        var stack = new Grid();
        stack.Children.Add(pill);
        stack.Children.Add(row);
        pill.SizeChanged += (_, _) => Place();
        Element = new Border { Height = 38, Padding = new Thickness(2), CornerRadius = new CornerRadius(19), BorderThickness = new Thickness(1), BorderBrush = PurchaseStyle.Brush(PurchaseStyle.Line), Child = stack };
        Ink();
    }

    float Step => (float)pill.ActualWidth / Math.Max(1, tabs.Count);

    void Ink()
    {
        for (var i = 0; i < tabs.Count; i++)
        {
            tabs[i].Label.Foreground = PurchaseStyle.Brush(i == index ? PurchaseStyle.Text : PurchaseStyle.Muted);
            AutomationProperties.SetItemStatus(tabs[i].Button, i == index ? "selected" : "");
        }
    }

    /// <summary>The pill spans the rail; a rounded clip shows the part under the selected tab.</summary>
    void Place()
    {
        var visual = SkydiveMotion.VisualOf(pill);
        var radius = new Vector2((float)pill.ActualHeight / 2);
        clip = visual.Compositor.CreateRectangleClip(index * Step, 0, (index + 1) * Step, (float)pill.ActualHeight, radius, radius, radius, radius);
        visual.Clip = clip;
    }

    public void Select(int to)
    {
        if (to == index) return;
        var right = to > index;
        index = to;
        Ink();
        if (clip is null || !SkydiveMotion.Enabled) { Place(); return; }
        Slide("Left", to * Step, right ? 0.36f : 0.22f, right ? 0.045f : 0);
        Slide("Right", (to + 1) * Step, right ? 0.22f : 0.36f, right ? 0 : 0.045f);
    }

    void Slide(string edge, float to, float seconds, float delay)
    {
        var frames = clip!.Compositor.CreateScalarKeyFrameAnimation();
        frames.InsertKeyFrame(1, to, clip.Compositor.CreateCubicBezierEasingFunction(new(0.32f, 0.72f), new(0, 1)));
        frames.Duration = TimeSpan.FromSeconds(seconds);
        frames.DelayTime = TimeSpan.FromSeconds(delay);
        clip.StartAnimation(edge, frames);
    }
}
