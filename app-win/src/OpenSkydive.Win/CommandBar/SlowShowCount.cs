namespace OpenSkydive.CommandBar;

/// <summary>
/// Slow shows in a row across the bar's windows (<see cref="FeedPacing"/>). Each window reports its own first frame, but
/// windows that come up together, the bar with a result card, are one show: they wait for the same graphics work, and
/// counted one by one a single slow start turned liquid glass off at once. A window whose show began before the last
/// slow first frame arrived belongs to that show and is not counted again.
/// </summary>
sealed class SlowShowCount(int limit)
{
    readonly object gate = new();
    int inARow;
    long lastSlowAt = long.MinValue;

    /// <summary>A first frame came in time: the row starts over.</summary>
    public void Fast() { lock (gate) inARow = 0; }

    /// <summary>
    /// A slow first frame at <paramref name="now"/> of a window shown at <paramref name="shownAt"/> (one clock for all
    /// windows); true when the row has reached the limit.
    /// </summary>
    public bool Slow(long shownAt, long now)
    {
        lock (gate)
        {
            if (inARow == 0 || shownAt >= lastSlowAt) { inARow++; lastSlowAt = now; }
            return inARow >= limit;
        }
    }
}
