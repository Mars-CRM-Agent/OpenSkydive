using System.Diagnostics;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Design.Motion;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Anchor animation for the command bar, as macOS PanelFlight.swift. A tray-icon click sends our cursor (the
/// companion glyph) flying up out of the icon; on its way to its place it opens into the bar: 0.55 s, ease-out
/// cubic on position, scale 0.11 → 1, morph from glyph to bar, opacity min(1, 6t). Closing folds the bar back into
/// the glyph, which flies down into the icon: 0.45 s, ease-in quadratic, morph 1 − min(1, 1.6t), opacity
/// min(1, 7(1 − t)). Opened any other way (shortcut, menu, link) the bar appears and disappears at once. Reduce
/// Motion leaves only a 0.15 s fade. The window moves frame by frame, so the live glass keeps rendering.
/// </summary>
public sealed class PanelFlight
{
    public const double LaunchDuration = 0.55, LandDuration = 0.45, TileScale = 0.11;

    /// <summary>Puts the bar's look for one frame: content scale, morph 0 (glyph only) … 1 (bar only), opacity.</summary>
    readonly Action<double, double, double> look;
    /// <summary>Moves the window's top-left to this screen pixel.</summary>
    readonly Action<int, int> move;
    readonly Stopwatch clock = new();
    Func<double, bool>? tick;
    double duration;

    public PanelFlight(Action<double, double, double> look, Action<int, int> move)
    {
        this.look = look;
        this.move = move;
    }

    /// <summary>The tray icon's centre (screen pixels) the bar came from; null when it was opened another way.</summary>
    public (int X, int Y)? Anchor { get; private set; }
    public bool IsLanding { get; private set; }
    public bool IsFolding { get; private set; }
    public bool IsFlying => tick is not null;
    public DateTime LandedAt { get; private set; } = DateTime.MinValue;

    /// <summary>
    /// Readies a launch from <paramref name="anchor"/> (null: no flight). The window is already sized; it is put
    /// small and transparent on the anchor before it is shown.
    /// </summary>
    public void Prepare((int X, int Y)? anchor, int width, int height)
    {
        Stop();
        IsLanding = IsFolding = false;
        Anchor = anchor;
        if (anchor is not { } a) { look(1, 1, 1); return; }
        if (SkydiveMotion.Enabled)
        {
            look(TileScale, 0, 0);
            move(a.X - width / 2, a.Y - height / 2);
        }
        else look(1, 1, 0);
    }

    /// <summary>Flies the prepared bar to its place (top-left <paramref name="x"/>, <paramref name="y"/>).</summary>
    public void Launch(int x, int y, int width, int height)
    {
        if (Anchor is not { } a) return;
        var motion = SkydiveMotion.Enabled;
        int fromX = a.X - width / 2, fromY = a.Y - height / 2;
        Run(motion ? LaunchDuration : 0.15, t =>
        {
            if (motion)
            {
                var e = 1 - Math.Pow(1 - t, 3);
                move((int)Math.Round(fromX + (x - fromX) * e), (int)Math.Round(fromY + (y - fromY) * e));
                look(TileScale + (1 - TileScale) * e, t, Math.Min(1, t * 6));
            }
            else look(1, 1, Math.Min(1, t * 6));
        }, () => { });
    }

    /// <summary>Flies the bar back into its anchor, then runs <paramref name="done"/>; without an anchor at once.</summary>
    public void Land(int x, int y, int width, int height, Action done)
    {
        if (IsLanding) return;
        if (Anchor is not { } a) { Stop(); look(1, 1, 1); done(); LandedAt = DateTime.UtcNow; return; }
        IsLanding = true;
        var motion = SkydiveMotion.Enabled;
        int toX = a.X - width / 2, toY = a.Y - height / 2;
        Run(motion ? LandDuration : 0.15, t =>
        {
            if (motion)
            {
                var e = t * t;
                move((int)Math.Round(x + (toX - x) * e), (int)Math.Round(y + (toY - y) * e));
                look(1 - (1 - TileScale) * e, 1 - Math.Min(1, t * 1.6), Math.Min(1, (1 - t) * 7));
            }
            else look(1, 1, Math.Min(1, (1 - t) * 7));
        }, () =>
        {
            IsLanding = false;
            done();
            look(1, 1, 1);
            LandedAt = DateTime.UtcNow;
        });
    }

    /// <summary>Where the next landing goes: the icon that was just clicked, or nowhere (close at once).</summary>
    public void Retarget((int X, int Y)? anchor) { if (!IsLanding) Anchor = anchor; }

    /// <summary>Keep the bar under the badge for its first frame, then draw its ends into the mark.</summary>
    public void Fold(Action done)
    {
        IsLanding = IsFolding = true;
        Run(.18, t =>
        {
            if (t == 0) return;
            var e = t * t * (3 - 2 * t);
            look(1 - .84 * e, 1 - .82 * e, 1);
        }, () =>
        {
            IsLanding = IsFolding = false;
            done();
            look(1, 1, 1);
        });
    }

    /// <summary>Ends any flight at once without its completion and puts the content back at rest.</summary>
    public void Cancel()
    {
        Stop();
        IsLanding = IsFolding = false;
        look(1, 1, 1);
    }

    void Run(double seconds, Action<double> step, Action done)
    {
        Stop();
        duration = seconds;
        clock.Restart();
        step(0);
        tick = t =>
        {
            step(t);
            if (t < 1) return true;
            done();
            return false;
        };
        CompositionTarget.Rendering += OnFrame;
    }

    void OnFrame(object? sender, object e)
    {
        var t = Math.Min(1, clock.Elapsed.TotalSeconds / duration);
        if (tick?.Invoke(t) != true) Stop();
    }

    void Stop()
    {
        if (tick is null) return;
        CompositionTarget.Rendering -= OnFrame;
        tick = null;
    }
}
