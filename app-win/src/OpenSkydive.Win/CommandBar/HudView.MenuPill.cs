using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;

namespace OpenSkydive.CommandBar;

/// <summary>The two capsules that open a card (Voice, Agent): icon, text and a chevron its <see cref="DropdownMorph"/> turns.</summary>
public sealed partial class HudView
{
    static Grid MakeAgentPill(string glyph, string text, DropdownMorph menu) =>
        MakeMenuPill(new FontIcon { Glyph = glyph, FontSize = 16, Foreground = new SolidColorBrush(Colors.White) }, text, menu, double.PositiveInfinity, double.PositiveInfinity, fills: true);

    /// <summary>`fills`: the capsule takes the row's remaining width, text left-aligned and the chevron at its right end; given less room, the text trims with an ellipsis.</summary>
    static Grid MakeMenuPill(UIElement icon, string text, DropdownMorph menu, double maxWidth, double textMax, bool fills = false)
    {
        var host = new Grid
        {
            Height = 40,
            MaxWidth = maxWidth,
            HorizontalAlignment = fills ? HorizontalAlignment.Stretch : HorizontalAlignment.Left,
            CornerRadius = new CornerRadius(20),
        };
        HudGlass.Dress(host, 20);
        var row = new Grid { ColumnSpacing = 8, Padding = new Thickness(16, 0, fills ? 16 : 14, 0), VerticalAlignment = VerticalAlignment.Center };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        // Star, not Auto: an Auto column measures its text without a limit, so the text was cut off instead of trimmed.
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var label = new TextBlock
        {
            Text = text,
            FontFamily = new FontFamily("Segoe UI Variable Text"),
            FontSize = 16,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = new SolidColorBrush(Colors.White),
            TextTrimming = TextTrimming.CharacterEllipsis,
            MaxLines = 1,
            MaxWidth = textMax,
            HorizontalAlignment = HorizontalAlignment.Left,
            VerticalAlignment = VerticalAlignment.Center,
        };
        var chevron = new FontIcon
        {
            Glyph = "\uE70D",
            RenderTransformOrigin = new Windows.Foundation.Point(0.5, 0.5),
            RenderTransform = menu.NewChevron(),
            FontSize = 12,
            Foreground = new SolidColorBrush(Colors.White),
            VerticalAlignment = VerticalAlignment.Center,
        };
        Grid.SetColumn(label, 1);
        Grid.SetColumn(chevron, 2);
        row.Children.Add(icon);
        row.Children.Add(label);
        row.Children.Add(chevron);
        host.Children.Add(row);
        return host;
    }
}
