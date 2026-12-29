using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Windows.Foundation;

namespace OpenSkydive.Win.Onboarding;

/// <summary>A horizontal row like StackPanel that starts a new line when the next item does not fit.</summary>
internal sealed partial class WrapRow : Panel
{
    public double Spacing { get; init; }

    protected override Size MeasureOverride(Size available)
    {
        foreach (var child in Children) child.Measure(new Size(available.Width, double.PositiveInfinity));
        return Lay(available.Width, null);
    }

    protected override Size ArrangeOverride(Size final)
    {
        Lay(final.Width, (child, rect) => child.Arrange(rect));
        return final;
    }

    private Size Lay(double width, Action<UIElement, Rect>? place)
    {
        double y = 0, widest = 0;
        var line = new List<UIElement>();
        void Flush()
        {
            if (line.Count == 0) return;
            var height = line.Max(c => c.DesiredSize.Height);
            double x = 0;
            foreach (var child in line)
            {
                place?.Invoke(child, new Rect(x, y, child.DesiredSize.Width, height));
                x += child.DesiredSize.Width + Spacing;
            }
            widest = Math.Max(widest, x - Spacing);
            y += height + Spacing;
            line.Clear();
        }
        double used = 0;
        foreach (var child in Children)
        {
            if (child.Visibility == Visibility.Collapsed) continue;
            if (line.Count > 0 && used + child.DesiredSize.Width > width + 0.5) { Flush(); used = 0; }
            line.Add(child);
            used += child.DesiredSize.Width + Spacing;
        }
        Flush();
        return new Size(widest, Math.Max(0, y - Spacing));
    }
}
