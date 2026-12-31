using System.Diagnostics;

namespace OpenSkydive.CommandBar;

/// <summary>
/// How long a shown window waits for its first desktop frame (<see cref="MagnifierSource"/>). The window shows no glass
/// until that frame is on the surface (<see cref="LiquidLayer"/>), so a machine whose capture runs slow (a weak or
/// switched laptop GPU) would open the bar late every time: after <see cref="SlowShows"/> slow shows in a row the bar
/// goes back to the blur backdrop, which DWM draws without a capture. <c>OPENSKYDIVE_GLASS_FEED_DELAY_MS</c> holds
/// back each show's first frame that long, to test the fallback on a fast machine.
/// </summary>
sealed class FeedPacing
{
    /// <summary>A first frame later than this after the window showed counts as slow.</summary>
    public const int SlowMs = 250;
    /// <summary>Slow shows in a row that turn liquid glass off; one slow first show (cold start) is forgiven.</summary>
    public const int SlowShows = 2;

    static readonly SlowShowCount slow = new(SlowShows);
    static readonly int injectedDelayMs =
        int.TryParse(Environment.GetEnvironmentVariable("OPENSKYDIVE_GLASS_FEED_DELAY_MS"), out var ms) ? Math.Max(0, ms) : 0;

    readonly Stopwatch sinceShown = new();
    long shownAt;

    public void Shown()
    {
        shownAt = Stopwatch.GetTimestamp();
        sinceShown.Restart();
    }

    /// <summary>True while the test hook still holds back this show's first frame.</summary>
    public bool Hold() => injectedDelayMs > 0 && sinceShown.ElapsedMilliseconds < injectedDelayMs;

    /// <summary>The first frame of this show arrived: its delay, and whether the feed is too slow to keep.</summary>
    public (long Ms, bool TooSlow) FirstFrame()
    {
        var ms = sinceShown.ElapsedMilliseconds;
        if (ms <= SlowMs) { slow.Fast(); return (ms, false); }
        return (ms, slow.Slow(shownAt, Stopwatch.GetTimestamp()));
    }
}
