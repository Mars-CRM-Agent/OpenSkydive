using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Design.Motion;
using Windows.Foundation;

namespace OpenSkydive.CommandBar;

/// <summary>
/// A status-row card that grows out of its capsule and melts back into it, as macOS GlassDropdown.swift: one value
/// <c>e</c>, driven by a spring (open 0.42 s bounce 0.22, close 0.3 s bounce 0), sets the card's width and height
/// (capsule → rows' natural size), corner (capsule half height → 18), drop (0 → capsule height + 8) and the rows'
/// fade <c>max(0, 1.7e − 0.7)</c>. While it moves, capsule and card are drawn as one <see cref="GlassBlob"/> with a
/// liquid neck between them; at rest each wears its own glass again. The capsule's chevron turns on its own spring
/// (0.3 s, no bounce), so opening a card never has to rebuild the capsule.
/// </summary>
sealed class DropdownMorph
{
    const double Gap = 8, Radius = 18, MinCardWidth = 250, Inset = 14;
    readonly Grid card;
    readonly FrameworkElement rows;
    readonly FrameworkElement layer;
    readonly GlassBlob blob;
    readonly Func<Button?> trigger;
    readonly Action<bool> onRoomNeeded;
    readonly MorphSpring spring = new(), turn = new();
    RotateTransform chevron = new();
    Size natural;
    TimeSpan? lastFrame;
    bool hooked;
    Panel? bareCapsule;
    bool cardBare;

    public DropdownMorph(Grid card, FrameworkElement rows, FrameworkElement layer, GlassBlob blob, Func<Button?> trigger, Action<bool> onRoomNeeded)
    {
        this.card = card;
        this.rows = rows;
        this.layer = layer;
        this.blob = blob;
        this.trigger = trigger;
        this.onRoomNeeded = onRoomNeeded;
        card.MinWidth = 0;
        rows.HorizontalAlignment = HorizontalAlignment.Left;
        rows.VerticalAlignment = VerticalAlignment.Top;
    }

    /// <summary>True while the card is between capsule and rest: the capsule's own glass is off then.</summary>
    public bool Moving => !spring.Settled;

    /// <summary>The transform for a new capsule's chevron, at the angle the old capsule's chevron had reached.</summary>
    public RotateTransform NewChevron() => chevron = new RotateTransform { Angle = 180 * turn.Value };

    public void SetOpen(bool open)
    {
        if (spring.Target == (open ? 1 : 0)) return;
        if (open) { onRoomNeeded(true); card.Visibility = Visibility.Visible; Measure(); }
        spring.To(open ? 1 : 0, open ? 0.42 : 0.3, open ? 0.22 : 0, reduceMotion: !SkydiveMotion.Enabled);
        turn.To(open ? 1 : 0, 0.3, 0, reduceMotion: !SkydiveMotion.Enabled);
        if (!hooked) { hooked = true; lastFrame = null; CompositionTarget.Rendering += OnFrame; }
        Apply();
    }

    /// <summary>The rows changed (a refresh rebuilt them): take their new natural size and re-place the card.</summary>
    public void Sync()
    {
        if (spring.Target == 1) Measure();
        Apply();
    }

    void Measure()
    {
        rows.Width = double.NaN;
        rows.Measure(new Size(double.PositiveInfinity, double.PositiveInfinity));
        var w = Math.Max(MinCardWidth, Math.Ceiling(rows.DesiredSize.Width) + Inset);
        natural = new Size(w, Math.Ceiling(rows.DesiredSize.Height) + Inset);
        // Laid out once at the natural size, then framed and clipped to the moving size (SwiftUI .fixedSize()).
        rows.Width = w - Inset;
    }

    void OnFrame(object? sender, object e)
    {
        var now = (e as RenderingEventArgs)?.RenderingTime ?? TimeSpan.Zero;
        var dt = lastFrame is { } last ? (now - last).TotalSeconds : 1 / 60.0;
        lastFrame = now;
        spring.Step(dt);
        turn.Step(dt);
        chevron.Angle = 180 * turn.Value;
        Apply();
        if (!spring.Settled || !turn.Settled) return;
        CompositionTarget.Rendering -= OnFrame;
        hooked = false;
        if (spring.Target == 0) onRoomNeeded(false);
    }

    void Apply()
    {
        var e = spring.Value;
        var t = TriggerRect();
        if (t is not { } cap || (e <= 0 && spring.Settled))
        {
            card.Visibility = Visibility.Collapsed;
            blob.Hide();
            SetCapsuleBare(false);
            return;
        }
        double Mix(double closed, double open) => closed + (open - closed) * e;
        var w = Math.Max(1, Mix(cap.Width, natural.Width));
        var h = Math.Max(1, Mix(cap.Height, natural.Height));
        var r = Math.Max(0, Mix(cap.Height / 2, Radius));
        var y = cap.Y + (cap.Height + Gap) * e;
        card.Width = w;
        card.Height = h;
        card.Margin = new Thickness(cap.X, y, 0, 0);
        card.CornerRadius = new CornerRadius(r);
        card.Visibility = Visibility.Visible;
        rows.Opacity = Math.Clamp(e * 1.7 - 0.7, 0, 1);

        var moving = !spring.Settled;
        if (moving != cardBare) { HudGlass.SetBare(card, moving); cardBare = moving; }
        SetCapsuleBare(moving);
        if (!moving) { blob.Hide(); return; }
        var gap = y - cap.Bottom;
        var neck = gap <= 0 ? 1 : Math.Max(0, 1 - gap / Gap);
        blob.Show(cap, new Rect(cap.X, y, w, h), (float)r, (float)neck);
    }

    /// <summary>The trigger capsule in the layer's coordinates, or null when it is not laid out.</summary>
    Rect? TriggerRect()
    {
        if (trigger() is not { } button || button.ActualWidth <= 0 || button.XamlRoot is null) return null;
        try { return button.TransformToVisual(layer).TransformBounds(new Rect(0, 0, button.ActualWidth, button.ActualHeight)); }
        catch (ArgumentException) { return null; }
    }

    /// <summary>The capsule's own glass is off while the blob draws it; a rebuilt capsule is caught up here too.</summary>
    void SetCapsuleBare(bool bare)
    {
        var host = trigger()?.Content as Panel;
        if (bareCapsule is { } old && !ReferenceEquals(old, host)) { HudGlass.SetBare(old, false); bareCapsule = null; }
        if (host is null) return;
        if (bare == ReferenceEquals(bareCapsule, host)) return;
        HudGlass.SetBare(host, bare);
        bareCapsule = bare ? host : null;
    }
}
