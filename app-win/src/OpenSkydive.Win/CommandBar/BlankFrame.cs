namespace OpenSkydive.CommandBar;

/// <summary>
/// Whether a desktop frame from <see cref="MagnifierSource"/> holds nothing. On some systems (issue #146: Windows 11 on
/// Intel integrated graphics) the Magnification control draws only black, and glass over that copy is a black box the
/// size of the window. Each show checks its frames until one has content; <see cref="Limit"/> blank frames in a row
/// send the bar back to the blur backdrop. A desktop that really is black behind the bar falls back too, which looks
/// the same there. <c>OPENSKYDIVE_GLASS_FEED_BLANK=1</c> treats every frame as blank, to test the fallback on a
/// machine whose magnifier works.
/// </summary>
static class BlankFrame
{
    /// <summary>Blank first frames in a row that turn liquid glass off (the 1 s frame watchdog catches a feed that stops).</summary>
    public const int Limit = 6;
    /// <summary>A colour channel at or under this counts as black; premultiplied, so a clear pixel counts too.</summary>
    const byte Dark = 2;
    /// <summary>Sample points per axis.</summary>
    const int Samples = 64;

    static readonly bool forced = Environment.GetEnvironmentVariable("OPENSKYDIVE_GLASS_FEED_BLANK") == "1";

    /// <summary>True when every sampled pixel of a B8G8R8A8 image, <paramref name="width"/> pixels per row, is black or clear.</summary>
    public static bool IsBlank(byte[] bgra, int width, int height)
    {
        if (forced) return true;
        if (width <= 0 || height <= 0 || bgra.Length < width * height * 4) return false;
        int stepX = Math.Max(1, width / Samples), stepY = Math.Max(1, height / Samples);
        for (var y = 0; y < height; y += stepY)
            for (var x = 0; x < width; x += stepX)
            {
                var i = (y * width + x) * 4;
                if (bgra[i] > Dark || bgra[i + 1] > Dark || bgra[i + 2] > Dark) return false;
            }
        return true;
    }
}
