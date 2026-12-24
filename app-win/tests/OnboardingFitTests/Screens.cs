using OpenSkydive.Win.Shell;
using Windows.Graphics;

namespace OpenSkydive.FitTests;

/// <summary>A display setup and the size its work area leaves inside the onboarding window's frame, in DIPs.</summary>
internal sealed record Screen(int Width, int Height, int Scale)
{
    public string Name => $"{Width}x{Height}@{Scale}";
    /// <summary>The taskbar is 48 DIP high.</summary>
    public (double W, double H) Page(int designW, int designH)
    {
        var s = Scale / 100.0;
        var workH = Height - (int)Math.Round(48 * s);
        var size = WindowFit.VisibleSize(designW, designH, s, new RectInt32(0, 0, Width, workH));
        if (size.Width > Width || size.Height > workH) throw new InvalidOperationException($"window {size.Width}x{size.Height} outside the work area of {Name}");
        // The frame Windows draws inside the window's rectangle: 1 px on each side at 100 %, 2 px at 150 % to 225 %.
        var frame = 2 * Math.Round(s, MidpointRounding.AwayFromZero);
        return ((size.Width - frame) / s, (size.Height - frame) / s);
    }

    private static readonly int[] Scales = [100, 125, 150, 175, 200, 225, 250, 300];
    private static readonly (int W, int H)[] Sizes = [(1366, 768), (1920, 1080), (2560, 1440), (2880, 1800), (3840, 2160)];

    /// <summary>
    /// Windows offers a scale only while the display keeps about 600 DIP of height; a custom scale can go past it, so
    /// those sizes run as "beyond".
    /// </summary>
    public bool Offered => Height * 100 / Scale >= 600;

    public static IEnumerable<Screen> All => from s in Sizes from p in Scales select new Screen(s.W, s.H, p);
}
