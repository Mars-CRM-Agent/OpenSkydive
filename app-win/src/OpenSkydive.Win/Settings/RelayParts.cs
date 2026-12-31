using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.Win.Settings;

/// <summary>Pieces of the relay cards and dialog (<see cref="RelayPane"/>, <see cref="RelayDialog"/>), as macOS RelayCards.swift.</summary>
internal static class RelayParts
{
    /// <summary>A section label with a "Geek edition" chip: a feature the user deploys and connects (macOS editionChip).</summary>
    public static StackPanel GeekSectionLabel(string title)
    {
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        var label = WindowChrome.MakeSectionLabel(title);
        row.Children.Add(label);
        var chip = VoiceParts.Chip("\uE90F", Loc.T("Edition_Geek"));
        chip.VerticalAlignment = VerticalAlignment.Center;
        chip.Margin = new Thickness(0, 6, 0, 0);
        row.Children.Add(chip);
        return row;
    }

    /// <summary>The two-letter tile, teal to indigo (macOS MonogramTile).</summary>
    public static Border Monogram(string name) => new()
    {
        Width = 46, Height = 46, CornerRadius = new CornerRadius(11), VerticalAlignment = VerticalAlignment.Top,
        Background = new LinearGradientBrush
        {
            StartPoint = new Windows.Foundation.Point(0, 0), EndPoint = new Windows.Foundation.Point(1, 1),
            GradientStops = { new GradientStop { Color = WindowChrome.Hex(0x30B0C7), Offset = 0 }, new GradientStop { Color = WindowChrome.Hex(0x5856D6), Offset = 1 } },
        },
        Child = new TextBlock
        {
            Text = new string([.. name.Take(2)]).ToUpperInvariant(), FontSize = 17, FontWeight = VoiceParts.Semibold, Foreground = new SolidColorBrush(Colors.White),
            HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center,
        },
    };

    /// <summary>The model maker's mark when the service names one and the app ships its file (Assets/Brands), else the
    /// two-letter tile; both 46 px with the same corners, as macOS ModelBrandTile.</summary>
    public static Border Tile(string? brand, string name) =>
        brand is not null && File.Exists(System.IO.Path.Combine(AppContext.BaseDirectory, "Assets", "Brands", brand + ".png"))
            ? VoiceParts.BrandTile(brand) : Monogram(name);

    /// <summary>A card: tile, name and detail, chips, the buttons on the right, then an optional note; tinted while it serves.</summary>
    public static UIElement Card(string name, string? brand, string detail, IEnumerable<Border> chips, UIElement buttons, bool serving, UIElement? note)
    {
        var text = new StackPanel { Spacing = 3 };
        text.Children.Add(new TextBlock { Text = name, FontSize = 14, FontWeight = VoiceParts.Semibold, Foreground = new SolidColorBrush(WindowChrome.TextPrimary) });
        text.Children.Add(new TextBlock { Text = detail, FontSize = 13, Foreground = new SolidColorBrush(WindowChrome.TextSecondary), TextTrimming = TextTrimming.CharacterEllipsis });
        var check = new FontIcon { Glyph = "\uEC61", FontSize = 17, Foreground = new SolidColorBrush(VoiceParts.Accent), VerticalAlignment = VerticalAlignment.Top, Visibility = serving ? Visibility.Visible : Visibility.Collapsed };
        var top = new Grid { ColumnSpacing = 12 };
        top.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        top.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        top.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var tile = Tile(brand, name);
        Grid.SetColumn(text, 1); Grid.SetColumn(check, 2);
        top.Children.Add(tile); top.Children.Add(text); top.Children.Add(check);

        var wrap = new WrapPanel { Spacing = 6, VerticalAlignment = VerticalAlignment.Bottom };
        foreach (var c in chips) wrap.Children.Add(c);
        var bottom = new Grid { ColumnSpacing = 8 };
        bottom.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        bottom.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        Grid.SetColumn((FrameworkElement)buttons, 1);
        bottom.Children.Add(wrap); bottom.Children.Add(buttons);

        var stack = new StackPanel { Spacing = 8 };
        stack.Children.Add(top); stack.Children.Add(bottom);
        if (note is not null) stack.Children.Add(note);
        return new Border
        {
            Child = stack, Padding = new Thickness(12), CornerRadius = new CornerRadius(10),
            BorderBrush = new SolidColorBrush(WindowChrome.BorderSubtle), BorderThickness = new Thickness(1),
            Background = new SolidColorBrush(serving ? Color.FromArgb(26, 10, 132, 255) : WindowChrome.BgCard),
        };
    }

    /// <summary>src/providers.js ProviderInputError codes with a Relay_Err_ string (issue #442; macOS RelayInputError).</summary>
    static readonly string[] InputCodes = ["name_invalid", "name_reserved", "name_too_close", "fallbacks_not_list", "fallback_self", "fallback_unknown", "base_url_invalid", "base_url_scheme", "needs_url_model"];

    /// <summary>A refused save in the app's language; a code this build does not know keeps the service's English message.</summary>
    public static string? InputError(RelaySetResult r)
    {
        if (r.Code is not { } c || !InputCodes.Contains(c)) return r.Error;
        string P(string k) => r.Params is { } p && p.TryGetValue(k, out var v) ? v : "";
        return Loc.Format("Relay_Err_" + c, P("name"), P("other"));
    }

    /// <summary>src/provider-test.js `reason` codes with a Relay_Fail_ string.</summary>
    static readonly string[] Reasons = ["key", "model", "endpoint", "quota", "busy", "timeout", "local", "network", "server", "refused"];

    /// <summary>What a failed test says, and what to do about it (macOS RelayTestNote).</summary>
    public static UIElement TestNote(RelayTest t, string model)
    {
        var s = new StackPanel { Spacing = 3 };
        void Line(string? text, Color color, int lines = 3, bool selectable = false)
        {
            if (string.IsNullOrEmpty(text)) return;
            s.Children.Add(new TextBlock { Text = text, FontSize = 11, Foreground = new SolidColorBrush(color), TextWrapping = TextWrapping.Wrap, MaxLines = lines, IsTextSelectionEnabled = selectable });
        }
        // What is wrong and what to do, in the app's language; the server's own reply stays as detail.
        var worded = t.Reason is { } r && Reasons.Contains(r) ? Loc.T("Relay_Fail_" + r) : null;
        if (worded is not null)
        {
            Line(worded, WindowChrome.StatusRed);
            Line(t.Error, WindowChrome.TextSecondary, 2, selectable: true);
        }
        else
        {
            Line(t.Error, WindowChrome.StatusRed);
            Line(t.Hint, WindowChrome.TextSecondary);
        }
        if (t.ModelListed == false && t.Models is { Count: > 0 } ids)
            Line(Loc.Format("Relay_NotListed", model, string.Join(", ", ids.Take(12))), WindowChrome.StatusAmber);
        return s;
    }
}
