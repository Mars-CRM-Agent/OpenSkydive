using System.Numerics;
using Microsoft.UI.Composition;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Hosting;
using Microsoft.UI.Xaml.Media;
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
    readonly Color ink;
    public Button Element { get; }

    public PurchaseButton(string title, bool quiet, Action onClick, string? id = null)
    {
        ink = quiet ? PurchaseStyle.Text : Microsoft.UI.Colors.White;
        label = PurchaseStyle.Label(title, 15, ink, strong: true);
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        row.Children.Add(ring);
        row.Children.Add(label);
        Brush fill = quiet ? PurchaseStyle.Brush(PurchaseStyle.Chip) : new LinearGradientBrush
        {
            StartPoint = new(0, 0.5), EndPoint = new(1, 0.5),
            GradientStops = { new GradientStop { Color = PurchaseStyle.Amber, Offset = 0 }, new GradientStop { Color = PurchaseStyle.Orange, Offset = 1 } }
        };
        Element = PurchaseStyle.Bare(row, fill, 22, onClick);
        Element.Height = 44;
        AutomationProperties.SetName(Element, title);
        if (id is not null) AutomationProperties.SetAutomationId(Element, id);
    }

    public void Set(string title, bool enabled, bool busy = false)
    {
        Element.IsEnabled = enabled;
        Element.Opacity = enabled || busy ? 1 : 0.5;
        ElementCompositionPreview.SetElementChildVisual(ring, busy ? PurchaseResult.Arc(ring, 16, 2, ink) : null);
        ring.Visibility = busy ? Visibility.Visible : Visibility.Collapsed;
        if (label.Text == title) return;
        label.Text = title;
        AutomationProperties.SetName(Element, title);
        SkydiveMotion.Enter(label, PurchaseStyle.Move(), 10);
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
