using Windows.UI;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Text colours on the bar's dark glass, as macOS's dark-scheme label colours on its HUD: white for body text, white
/// at 0.75 for secondary lines (status, times, menu headers and details), and white at 0.6 for the placeholder. They are
/// translucent white, not fixed greys, so they stay lighter than the glass however dark <see cref="GlassLegibility"/>
/// makes it: a fixed #686868 placeholder read 1.6:1 on the glass over a white window and 2.9:1 over a dark one.
/// </summary>
static class BarInk
{
    public static readonly Color Primary = Color.FromArgb(255, 255, 255, 255);
    public static readonly Color Secondary = Color.FromArgb(190, 255, 255, 255);
    public static readonly Color Placeholder = Color.FromArgb(153, 255, 255, 255);
}
