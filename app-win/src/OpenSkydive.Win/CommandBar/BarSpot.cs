using System.Globalization;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Where a move of the command bar lands: the agents' place_bar tool (src/agent/barplace.js, through openskydive://set)
/// and the "Reset to center" button in Settings. Geometry only, in physical pixels (y down), checked by
/// app-win/tests/BarSpotTests. The macOS app's copy is BarSpot.swift.
/// </summary>
public readonly record struct BarMove(string? To, int Dx = 0, int Dy = 0)
{
    public static readonly string[] Places = ["default", "top_left", "top", "top_right", "left", "middle", "right", "bottom_left", "bottom", "bottom_right"];
    /// <summary>DIPs one nudge step moves the bar.</summary>
    public const double Step = 60;
    /// <summary>DIPs between the top of the work area and the bar's window at its default place.</summary>
    public const double TopGap = 24;
    public static readonly BarMove Default = new("default");

    public static BarMove? Place(string name) => Places.Contains(name) ? new BarMove(name) : null;

    /// <summary>"down:2" as openskydive://set?barNudge= carries it; the steps are 1 to 10.</summary>
    public static BarMove? Nudge(string value)
    {
        var part = value.Split(':');
        var n = 1;
        if (part.Length > 2 || (part.Length == 2 && !int.TryParse(part[1], NumberStyles.None, CultureInfo.InvariantCulture, out n)) || n is < 1 or > 10) return null;
        return part[0] switch
        {
            "up" => new BarMove(null, 0, -n),
            "down" => new BarMove(null, 0, n),
            "left" => new BarMove(null, -n, 0),
            "right" => new BarMove(null, n, 0),
            _ => null,
        };
    }

    /// <summary>The top-left corner of a <paramref name="w"/> × <paramref name="h"/> bar after this move from (x, y), whole in the work area.</summary>
    public (int X, int Y) Corner(int x, int y, int w, int h, (int Left, int Top, int Right, int Bottom) work, double dipScale)
    {
        if (To is not { } to) return Clamped(x + (int)Math.Round(Dx * Step * dipScale), y + (int)Math.Round(Dy * Step * dipScale), w, h, work);
        x = to.EndsWith("left", StringComparison.Ordinal) ? work.Left
            : to.EndsWith("right", StringComparison.Ordinal) ? work.Right - w
            : work.Left + (work.Right - work.Left - w) / 2;
        if (to.StartsWith("top_", StringComparison.Ordinal)) y = work.Top;
        else if (to.StartsWith("bottom", StringComparison.Ordinal)) y = work.Bottom - h;
        else if (to == "middle") y = work.Top + (work.Bottom - work.Top - h) / 2;
        else if (to is "default" or "top") y = work.Top + (int)Math.Round(TopGap * dipScale);
        return Clamped(x, y, w, h, work);
    }

    /// <summary>(x, y) moved so that the whole bar is visible; in a work area smaller than the bar its top left shows.</summary>
    public static (int X, int Y) Clamped(int x, int y, int w, int h, (int Left, int Top, int Right, int Bottom) work) =>
        (Math.Max(work.Left, Math.Min(x, work.Right - w)), Math.Max(work.Top, Math.Min(y, work.Bottom - h)));
}
