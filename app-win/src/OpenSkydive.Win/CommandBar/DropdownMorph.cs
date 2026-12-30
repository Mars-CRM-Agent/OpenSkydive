using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Design.Motion;
using Windows.Foundation;

namespace OpenSkydive.CommandBar;

/// <summary>Reveal the menu below its stationary trigger. Content keeps its natural size throughout.</summary>
sealed class DropdownMorph
{
    const double Gap = 8, MinCardWidth = 250, Inset = 14;
    readonly Grid card;
    readonly FrameworkElement rows, layer;
    readonly Func<Button?> trigger;
    readonly Action<bool> onRoomNeeded;
    readonly TranslateTransform offset = new();
    readonly RectangleGeometry clip = new();
    RotateTransform arrow = new();
    Size natural;
    TimeSpan? lastFrame;
    bool hooked, open;
    double progress, start, elapsed, duration, arrowStart, arrowTime;
    DropdownMorph? sibling;

    public DropdownMorph(Grid card, FrameworkElement rows, FrameworkElement layer, Func<Button?> trigger, Action<bool> onRoomNeeded)
    {
        this.card = card;
        this.rows = rows;
        this.layer = layer;
        this.trigger = trigger;
        this.onRoomNeeded = onRoomNeeded;
        rows.HorizontalAlignment = HorizontalAlignment.Left;
        rows.VerticalAlignment = VerticalAlignment.Top;
        rows.RenderTransform = offset;
        rows.Clip = clip;
    }

    public RotateTransform NewArrow() => arrow = new RotateTransform { Angle = 180 * progress };

    public bool Moving => hooked;

    public void SetOpen(bool value, DropdownMorph other)
    {
        if (value == open) return;
        open = value;
        sibling = other;
        start = progress;
        arrowStart = arrow.Angle;
        arrowTime = 0;
        elapsed = 0;
        duration = (open ? 0.245 : 0.17) * Math.Sqrt(open ? 1 - start : start);
        if (open)
        {
            onRoomNeeded(true);
            card.Visibility = Visibility.Visible;
        }
        card.IsHitTestVisible = false;
        if (!SkydiveMotion.Enabled || duration == 0)
        {
            progress = open ? 1 : 0;
            arrow.Angle = 180 * progress;
            Finish();
        }
        else if (!hooked)
        {
            hooked = true;
            lastFrame = null;
            CompositionTarget.Rendering += OnFrame;
        }
    }

    public void Sync()
    {
        if (open) Measure();
        Apply();
    }

    void Measure()
    {
        rows.Width = double.NaN;
        rows.Measure(new Size(double.PositiveInfinity, double.PositiveInfinity));
        var w = Math.Max(MinCardWidth, Math.Ceiling(rows.DesiredSize.Width) + Inset);
        natural = new Size(w, Math.Ceiling(rows.DesiredSize.Height) + Inset);
        card.Width = w;
        rows.Width = w - Inset;
    }

    void OnFrame(object? sender, object e)
    {
        var now = (e as RenderingEventArgs)?.RenderingTime ?? TimeSpan.Zero;
        var dt = lastFrame is { } last ? (now - last).TotalSeconds : 1 / 60.0;
        lastFrame = now;
        dt = Math.Clamp(dt, 0, 1.0 / 30);
        // The trigger acknowledges a switch immediately, including during the other menu's exit.
        arrowTime = Math.Min(1, arrowTime + dt / 0.16);
        arrow.Angle = arrowStart + ((open ? 180 : 0) - arrowStart) * arrowTime * (2 - arrowTime);
        // The cards share some screen space. Retire the old one before revealing its neighbour.
        if (open && sibling is { progress: > 0, open: false }) return;
        elapsed += dt * (!open && sibling?.open == true ? 1.8 : 1);
        var t = Math.Min(1, elapsed / duration);
        var ease = open ? 1 - Math.Pow(1 - t, 3) * (1 + 2 * t) : t * t * (3 - 2 * t);
        progress = open ? start + (1 - start) * ease : start * (1 - ease);
        Apply();
        if (t >= 1) Finish();
    }

    void Finish()
    {
        if (hooked) CompositionTarget.Rendering -= OnFrame;
        hooked = false;
        arrow.Angle = open ? 180 : 0;
        // Refresh the stationary input region even if layout rounded the last two frames to the same size.
        onRoomNeeded(open);
    }

    void Apply()
    {
        var e = progress;
        if (natural.Height * e < 22 || TriggerRect() is not { } cap)
        {
            card.Visibility = Visibility.Collapsed;
            return;
        }
        var y = cap.Bottom + 3 + (Gap - 3) * e;
        var h = natural.Height * e;
        card.Margin = new Thickness(Math.Clamp(cap.X, 0, Math.Max(0, layer.ActualWidth - natural.Width)), y, 0, 0);
        card.Height = h;
        card.Visibility = Visibility.Visible;
        offset.Y = -9 * (1 - e);
        clip.Rect = new Rect(0, -offset.Y, natural.Width, Math.Max(0, h - Inset));
        rows.Opacity = Math.Clamp((e - 0.18) / 0.54, 0, 1);
        card.IsHitTestVisible = open && e >= 0.85;
    }

    /// <summary>The trigger capsule in the layer's coordinates, or null when it is not laid out.</summary>
    Rect? TriggerRect()
    {
        if (trigger() is not { } button || button.ActualWidth <= 0 || button.XamlRoot is null) return null;
        try { return button.TransformToVisual(layer).TransformBounds(new Rect(0, 0, button.ActualWidth, button.ActualHeight)); }
        catch (ArgumentException) { return null; }
    }
}
