using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Controls.Primitives;
using Microsoft.UI.Xaml.Media;
using Windows.Foundation;

namespace OpenSkydive.FitTests;

/// <summary>
/// Walks a laid-out page and lists what a user could not see in full: text, pictures, cards and buttons past the
/// window or cut by a parent, text over other text, and main buttons that scroll away. Content below the fold of a
/// vertical ScrollViewer counts as reachable.
/// </summary>
internal sealed class ClipCheck(FrameworkElement root, TextBlock probe)
{
    private const double Slack = 1.0;
    /// <summary>The window's frame covers this much of the page's empty edge, and of the caption buttons in its corner.</summary>
    private const double Frame = 4;
    public List<string> Issues { get; } = [];
    public bool Scrolls { get; private set; }
    /// <summary>The smallest factor any text outside the demo pictures is drawn at; 1 = its own size.</summary>
    public double TextShrink { get; private set; } = 1;
    private readonly List<(DependencyObject E, Rect Seen, string Name)> _solid = [];

    public void Run()
    {
        Visit(root, new Rect(0, 0, root.ActualWidth, root.ActualHeight), null, false);
        for (var i = 0; i < _solid.Count; i++)
            for (var j = i + 1; j < _solid.Count; j++)
            {
                var hit = Cut(_solid[i].Seen, _solid[j].Seen);
                if (hit.Width > 2 && hit.Height > 2 && !Related(_solid[i].E, _solid[j].E))
                    Issues.Add($"overlap: {_solid[i].Name} / {_solid[j].Name}");
            }
    }

    private void Visit(DependencyObject node, Rect clip, Rect? view, bool picture)
    {
        if (node is UIElement { Visibility: Visibility.Collapsed } or UIElement { Opacity: 0 }) return;
        if (node is ScrollBar or Microsoft.Graphics.Canvas.UI.Xaml.CanvasControl) return;
        if (node is FrameworkElement e)
        {
            var rect = Bounds(e, new Rect(0, 0, e.ActualWidth, e.ActualHeight));
            if (VisualTreeHelper.GetParent(e) is FrameworkElement parent and not Canvas and not Viewbox and not ScrollContentPresenter && !ReferenceEquals(e, root))
            {
                var slot = LayoutInformation.GetLayoutSlot(e);
                double w = slot.Width - e.Margin.Left - e.Margin.Right, h = slot.Height - e.Margin.Top - e.Margin.Bottom;
                if (e.ActualWidth > w + Slack || e.ActualHeight > h + Slack)
                    clip = Cut(clip, Bounds(parent, new Rect(slot.X + e.Margin.Left, slot.Y + e.Margin.Top, Math.Max(0, w), Math.Max(0, h))));
            }
            if (e is TextBlock t) CheckText(t, rect, clip, view, picture);
            else if (e is Image or Button || e is Border { Background: not null, ActualHeight: > 1 })
            {
                Inside(InFrame(rect), clip, e is Button b ? $"button \"{Name(b)}\"" : e.GetType().Name + $" {e.ActualWidth:0}x{e.ActualHeight:0}");
                if (e is Button or Image && !picture) _solid.Add((e, view is { } v ? Cut(rect, v) : rect, e is Button bt ? $"button \"{Name(bt)}\"" : "Image"));
                if (e is Button { Background: SolidColorBrush { Color: { R: 0xFD, G: 0x6C, B: 0x26 } } } main && view is not null)
                    Issues.Add($"main button scrolls away: \"{Name(main)}\"");
            }
            if (e is Canvas or Viewbox) picture |= e is Canvas;
            if (e is ScrollViewer sv && !InTextBox(sv))
            {
                Inside(rect, clip, "scroll area");
                if (sv.ScrollableHeight > 0.5) Scrolls = true;
                if (sv.ScrollableWidth > 0.5) Issues.Add("scrolls sideways");
                clip = new Rect(Math.Max(rect.X, clip.X), -1e5, Math.Min(rect.Width, clip.Width), 2e5);
                view = rect;
            }
        }
        for (var i = 0; i < VisualTreeHelper.GetChildrenCount(node); i++) Visit(VisualTreeHelper.GetChild(node, i), clip, view, picture);
    }

    private void CheckText(TextBlock t, Rect rect, Rect clip, Rect? view, bool picture)
    {
        if (t.Text.Length == 0 || t.ActualWidth <= 0) return;
        var glyph = t.Text.Length == 1 && t.Text[0] is >= '\uE000' and <= '\uF8FF';
        probe.Text = t.Text;
        probe.FontSize = t.FontSize;
        probe.FontWeight = t.FontWeight;
        probe.FontFamily = t.FontFamily;
        probe.TextWrapping = t.TextWrapping;
        probe.IsTextScaleFactorEnabled = t.IsTextScaleFactorEnabled;
        // Two pixels of room: a text block is as wide as its ink after rounding, and would wrap again at exactly that width.
        probe.Measure(new Size(t.TextWrapping == TextWrapping.NoWrap ? double.PositiveInfinity : t.ActualWidth + 2, double.PositiveInfinity));
        double needW = probe.DesiredSize.Width, needH = probe.DesiredSize.Height;
        var name = glyph ? $"icon U+{(int)t.Text[0]:X4}" : $"\"{(t.Text.Length > 28 ? t.Text[..28] + "…" : t.Text)}\"";
        var scale = t.ActualHeight > 0 ? rect.Height / t.ActualHeight : 1;
        if (!picture && !glyph) TextShrink = Math.Min(TextShrink, scale);
        // Compared with the text's own box and with everything that cuts it off further up.
        // Rounded line heights add up to a pixel or two in a long text; a missing line is at least 13.
        var wraps = t.TextWrapping != TextWrapping.NoWrap;
        if ((!wraps && needW > t.ActualWidth + Slack) || needH > t.ActualHeight + (wraps ? 3 : Slack))
            Issues.Add($"text cut: {name} needs {needW:0}x{needH:0}, has {t.ActualWidth:0}x{t.ActualHeight:0}");
        else Inside(rect, clip, name);
        if (!picture && !glyph) _solid.Add((t, view is { } v ? Cut(rect, v) : rect, name));
    }

    private void Inside(Rect rect, Rect clip, string name)
    {
        if (rect.Width <= 0 || rect.Height <= 0) return;
        double left = clip.Left - rect.Left, top = clip.Top - rect.Top, right = rect.Right - clip.Right, bottom = rect.Bottom - clip.Bottom;
        if (Math.Max(Math.Max(left, right), Math.Max(top, bottom)) > Slack)
            Issues.Add($"cut: {name} by l{Math.Max(0, left):0} t{Math.Max(0, top):0} r{Math.Max(0, right):0} b{Math.Max(0, bottom):0}");
    }

    /// <summary>A box that only the window's frame cuts, without that edge. Text gets no such allowance.</summary>
    private Rect InFrame(Rect r) => new(r.X, r.Y,
        r.Right > root.ActualWidth && r.Right <= root.ActualWidth + Frame ? Math.Max(0, root.ActualWidth - r.X) : r.Width,
        r.Bottom > root.ActualHeight && r.Bottom <= root.ActualHeight + Frame ? Math.Max(0, root.ActualHeight - r.Y) : r.Height);

    private Rect Bounds(FrameworkElement e, Rect r) => e.TransformToVisual(root).TransformBounds(r);

    private static Rect Cut(Rect a, Rect b)
    {
        double x = Math.Max(a.X, b.X), y = Math.Max(a.Y, b.Y);
        return new Rect(x, y, Math.Max(0, Math.Min(a.Right, b.Right) - x), Math.Max(0, Math.Min(a.Bottom, b.Bottom) - y));
    }

    private static bool InTextBox(DependencyObject e)
    {
        for (var p = VisualTreeHelper.GetParent(e); p is not null; p = VisualTreeHelper.GetParent(p)) if (p is TextBox) return true;
        return false;
    }

    private static bool Related(DependencyObject a, DependencyObject b) => Above(a, b) || Above(b, a);
    private static bool Above(DependencyObject top, DependencyObject e)
    {
        for (DependencyObject? p = e; p is not null; p = VisualTreeHelper.GetParent(p)) if (ReferenceEquals(p, top)) return true;
        return false;
    }

    private static string Name(Button b) => Microsoft.UI.Xaml.Automation.AutomationProperties.GetName(b);
}
