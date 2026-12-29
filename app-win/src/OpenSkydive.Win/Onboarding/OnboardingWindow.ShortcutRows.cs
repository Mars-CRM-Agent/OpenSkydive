using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.Win.Onboarding;

/// <summary>
/// The shortcuts page's rows: the launcher as the one row that stands out, with the line that asks the user to
/// call it again today, and the voice and stop keys as two small rows under it. Mirrors the macOS
/// app/Sources/OpenSkydive/OnboardingShortcutRows.swift (LauncherRow, MinorKeyRow).
/// </summary>
public sealed partial class OnboardingWindow
{
    internal static Border MakeLauncherCard(OnboardingFit fit, string combo, Action onPick)
    {
        var keys = new WrapRow { Spacing = 6, HorizontalAlignment = HorizontalAlignment.Left };
        foreach (var raw in combo.Split('+', StringSplitOptions.RemoveEmptyEntries))
        {
            keys.Children.Add(new Border
            {
                MinHeight = 38,
                MinWidth = 38,
                CornerRadius = new CornerRadius(8),
                Padding = new Thickness(10, 0, 10, 0),
                Background = new SolidColorBrush(Color.FromArgb(217, Accent.R, Accent.G, Accent.B)),
                Child = new TextBlock
                {
                    Text = raw, FontSize = 20, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
                    Foreground = new SolidColorBrush(Colors.White),
                    HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center
                }
            });
        }
        var body = fit.Set(new StackPanel(), s => s.Spacing = fit.Of(12, 6));
        body.Children.Add(keys);
        body.Children.Add(new TextBlock
        {
            Text = Loc.Format("Onb_KeyOpenToday", combo), FontSize = 18, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = new SolidColorBrush(Colors.White), TextWrapping = TextWrapping.Wrap
        });
        body.Children.Add(new TextBlock
        {
            Text = Loc.T("Onb_KeyOpen"), FontSize = 13, Foreground = new SolidColorBrush(Secondary), TextWrapping = TextWrapping.Wrap
        });
        var card = fit.Set(new Border
        {
            CornerRadius = new CornerRadius(18),
            Background = new SolidColorBrush(SurfaceFill(36)),
            BorderBrush = new SolidColorBrush(Color.FromArgb(140, Accent.R, Accent.G, Accent.B)),
            BorderThickness = new Thickness(1),
            Child = body
        }, b => b.Padding = new Thickness(20, fit.Of(20, 10), 20, fit.Of(20, 10)));
        card.PointerPressed += (_, _) => onPick();
        return card;
    }

    internal static Border MakeMinorKeyRow(OnboardingFit fit, string combo, string title, Action onPick)
    {
        var row = new Grid { ColumnSpacing = 14 };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        var chip = MakeKeyChip(combo);
        row.Children.Add(chip);
        var text = new TextBlock
        {
            Text = title, FontSize = 13, Foreground = new SolidColorBrush(RowInactive), TextWrapping = TextWrapping.Wrap,
            VerticalAlignment = VerticalAlignment.Center
        };
        Grid.SetColumn(text, 1);
        row.Children.Add(text);
        var wrap = fit.Set(new Border { Background = new SolidColorBrush(Colors.Transparent), Child = row },
            b => b.Padding = new Thickness(20, fit.Of(4, 2), 20, fit.Of(4, 2)));
        wrap.PointerPressed += (_, _) => onPick();
        return wrap;
    }
}
