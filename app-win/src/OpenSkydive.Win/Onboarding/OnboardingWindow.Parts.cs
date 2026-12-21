using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.Win.Onboarding;

/// <summary>Drawn parts of the onboarding pages: feature glyphs, key chips, headers, rows and buttons.</summary>
public sealed partial class OnboardingWindow
{
    private static Grid FitToWindow(Grid page)
    {
        var box = new Viewbox { Stretch = Stretch.None, Child = page };
        var host = new Grid { RequestedTheme = ElementTheme.Dark, Background = page.Background, Children = { box } };
        host.SizeChanged += (_, e) =>
        {
            var fit = Math.Min(e.NewSize.Width / PageWidth, e.NewSize.Height / PageHeight);
            box.Stretch = fit < 0.98 ? Stretch.Uniform : Stretch.None;
        };
        return host;
    }

    private static FrameworkElement MakeFeatureGlyph(int kind)
    {
        var host = new Grid { Width = 40, Height = 28, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        if (kind == 0)
        {
            var bars = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 3, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
            foreach (var h in new double[] { 7, 15, 22, 15, 7 })
                bars.Children.Add(new Border { Width = 3, Height = h, CornerRadius = new CornerRadius(1.5), Background = new SolidColorBrush(Colors.White), VerticalAlignment = VerticalAlignment.Center });
            host.Children.Add(bars);
        }
        else if (kind == 1)
        {
            var back = new Border { Width = 20, Height = 15, CornerRadius = new CornerRadius(3), BorderBrush = new SolidColorBrush(Color.FromArgb(160, 255, 255, 255)), BorderThickness = new Thickness(1.6), HorizontalAlignment = HorizontalAlignment.Right, VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(0, 2, 4, 0) };
            var front = new Border { Width = 20, Height = 15, CornerRadius = new CornerRadius(3), Background = new SolidColorBrush(WindowChrome.Hex(0x161618)), BorderBrush = new SolidColorBrush(Colors.White), BorderThickness = new Thickness(1.6), HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Bottom, Margin = new Thickness(6, 0, 0, 2) };
            host.Children.Add(back);
            host.Children.Add(front);
        }
        else
        {
            host.Children.Add(new FontIcon { Glyph = "\uE8B0", FontSize = 22, Foreground = new SolidColorBrush(Colors.White), HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center });
        }
        return host;
    }

    internal static FrameworkElement MakeKeyChip(string combo)
    {
        var sp = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 3, MinWidth = 104, HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Center };
        foreach (var raw in combo.Split('+', StringSplitOptions.RemoveEmptyEntries))
        {
            sp.Children.Add(new Border
            {
                Height = 22,
                MinWidth = 22,
                CornerRadius = new CornerRadius(5),
                Padding = new Thickness(6, 0, 6, 0),
                Background = new SolidColorBrush(Color.FromArgb(36, 255, 255, 255)),
                VerticalAlignment = VerticalAlignment.Center,
                Child = new TextBlock
                {
                    Text = raw,
                    FontSize = 12,
                    FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
                    Foreground = new SolidColorBrush(Colors.White),
                    HorizontalAlignment = HorizontalAlignment.Center,
                    VerticalAlignment = VerticalAlignment.Center
                }
            });
        }
        return sp;
    }

    /// <summary>The page headline: plain white, so the accent stays the only colour.</summary>
    internal static Brush MakeHeadlineBrush() => new SolidColorBrush(Colors.White);

    internal static StackPanel MakeHeader(string title, string subtitle)
    {
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 20 };
        var iconPath = Path.Combine(AppContext.BaseDirectory, "Assets", "OpenSkydive.png");
        if (File.Exists(iconPath))
            row.Children.Add(new Image { Source = new BitmapImage(new Uri(iconPath)), Width = 64, Height = 64 });

        var text = new StackPanel { Spacing = 6, VerticalAlignment = VerticalAlignment.Center };
        text.Children.Add(new TextBlock { Text = title, FontSize = 42, FontWeight = Microsoft.UI.Text.FontWeights.Bold, Foreground = MakeHeadlineBrush() });
        text.Children.Add(new TextBlock { Text = subtitle, FontSize = 15, Foreground = new SolidColorBrush(Secondary), TextWrapping = TextWrapping.Wrap, MaxWidth = 800 });
        row.Children.Add(text);
        return row;
    }

    internal static Border MakeTrialPill(string text) => new()
    {
        CornerRadius = new CornerRadius(14),
        Padding = new Thickness(12, 6, 12, 6),
        Background = new SolidColorBrush(Color.FromArgb(26, 255, 255, 255)),
        BorderBrush = new SolidColorBrush(Color.FromArgb(46, 255, 255, 255)),
        BorderThickness = new Thickness(1),
        HorizontalAlignment = HorizontalAlignment.Left,
        Child = new TextBlock
        {
            Text = text,
            FontSize = 13,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = new SolidColorBrush(Colors.White)
        }
    };

    internal static Button MakePrimaryButton(string text, bool wide, Action onClick)
    {
        var content = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 12 };
        content.Children.Add(new TextBlock { Text = text, FontSize = 18, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold });
        content.Children.Add(new FontIcon { Glyph = "\uE72A", FontSize = 15, VerticalAlignment = VerticalAlignment.Center });

        var btn = new Button
        {
            Content = content,
            Height = 52,
            HorizontalAlignment = wide ? HorizontalAlignment.Stretch : HorizontalAlignment.Right,
            Padding = new Thickness(28, 0, 28, 0),
            CornerRadius = new CornerRadius(26),
            Background = new SolidColorBrush(Accent),
            Foreground = new SolidColorBrush(Colors.White),
            BorderBrush = new SolidColorBrush(Color.FromArgb(72, 255, 255, 255)),
            BorderThickness = new Thickness(1),
            UseSystemFocusVisuals = false,
            IsTabStop = false
        };
        btn.Click += (_, _) => onClick();
        AutomationProperties.SetName(btn, text);
        return btn;
    }

    internal static Button MakeActionPill(string text, Action onClick, bool accent = true)
    {
        var face = new Border
        {
            Height = 30,
            CornerRadius = new CornerRadius(15),
            Padding = new Thickness(12, 0, 12, 0),
            Background = new SolidColorBrush(accent ? Accent : Color.FromArgb(26, 255, 255, 255)),
            VerticalAlignment = VerticalAlignment.Center,
            Child = new TextBlock
            {
                Text = text,
                FontSize = 12,
                FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
                Foreground = new SolidColorBrush(Colors.White),
                VerticalAlignment = VerticalAlignment.Center
            }
        };
        return MakeAccessibleButton(face, text, onClick);
    }

    internal static Button MakeSecondaryLink(string text, Action onClick)
    {
        var label = new TextBlock
        {
            Text = text,
            FontSize = 14,
            FontWeight = Microsoft.UI.Text.FontWeights.Medium,
            Foreground = new SolidColorBrush(Secondary),
            HorizontalAlignment = HorizontalAlignment.Center,
            Margin = new Thickness(0, 8, 0, 4)
        };
        return MakeAccessibleButton(label, text, onClick);
    }

    internal static Button MakeAccessibleButton(FrameworkElement face, string name, Action onClick)
    {
        var btn = OpenSkydive.Design.Controls.ControlPalette.CreateBareButton();
        btn.Content = face;
        btn.HorizontalAlignment = face.HorizontalAlignment;
        btn.VerticalAlignment = face.VerticalAlignment;
        btn.Margin = face.Margin;
        face.Margin = new Thickness(0);
        AutomationProperties.SetName(btn, name);
        btn.Click += (_, _) => onClick();
        return btn;
    }

    internal static void AddApprovalRow(
        StackPanel host, string glyph, string title, bool ok, string detail,
        string actionLabel, Action action, bool divider, string? okLabel = null)
    {
        if (divider) host.Children.Add(new Border { Height = 1, Background = new SolidColorBrush(Color.FromArgb(20, 255, 255, 255)) });
        var grid = new Grid { ColumnSpacing = 12, Padding = new Thickness(16, 11, 16, 11) };
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var tile = new Border
        {
            Width = 36,
            Height = 36,
            CornerRadius = new CornerRadius(10),
            Background = new SolidColorBrush(Color.FromArgb(26, 255, 255, 255)),
            Child = new FontIcon { Glyph = glyph, FontSize = 16, Foreground = new SolidColorBrush(Colors.White), HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center }
        };
        grid.Children.Add(tile);

        var text = new StackPanel { Spacing = 2, VerticalAlignment = VerticalAlignment.Center };
        text.Children.Add(new TextBlock { Text = title, FontSize = 14, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, Foreground = new SolidColorBrush(Colors.White) });
        text.Children.Add(new TextBlock { Text = detail, FontSize = 11, Foreground = new SolidColorBrush(Secondary), TextWrapping = TextWrapping.Wrap });
        Grid.SetColumn(text, 1);
        grid.Children.Add(text);

        FrameworkElement statusEl;
        if (ok)
        {
            var granted = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 5, VerticalAlignment = VerticalAlignment.Center };
            granted.Children.Add(new FontIcon { Glyph = "\uE73E", FontSize = 13, Foreground = new SolidColorBrush(WindowChrome.StatusGreen) });
            granted.Children.Add(new TextBlock { Text = okLabel ?? Loc.T("Status_Ready"), FontSize = 13, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, Foreground = new SolidColorBrush(WindowChrome.StatusGreen) });
            statusEl = granted;
        }
        else
        {
            statusEl = MakeActionPill(actionLabel, action);
        }
        Grid.SetColumn(statusEl, 2);
        grid.Children.Add(statusEl);
        host.Children.Add(grid);
    }

    internal static Border CreateSceneRow(
        List<(Border Row, Border Bar, FrameworkElement Icon, TextBlock Title)> list,
        FrameworkElement lead, string title, int sceneIndex, double textMaxWidth, Action<int> onPick)
    {
        var titleBlock = new TextBlock
        {
            Text = title, FontSize = 18, FontWeight = Microsoft.UI.Text.FontWeights.Medium,
            Foreground = new SolidColorBrush(Secondary), TextWrapping = TextWrapping.Wrap,
            MaxWidth = textMaxWidth, HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Center
        };
        var row = new Grid { ColumnSpacing = 14 };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        lead.VerticalAlignment = VerticalAlignment.Center;
        Grid.SetColumn(lead, 0); row.Children.Add(lead);
        Grid.SetColumn(titleBlock, 1); row.Children.Add(titleBlock);
        var bar = new Border
        {
            Height = 2, Width = 0, CornerRadius = new CornerRadius(1),
            HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Bottom,
            Margin = new Thickness(0, 8, 0, 0), Background = new SolidColorBrush(Ember)
        };
        var content = new StackPanel();
        content.Children.Add(row); content.Children.Add(bar);
        var wrap = new Border { CornerRadius = new CornerRadius(18), Padding = new Thickness(20, 16, 20, 12), Child = content };
        wrap.PointerPressed += (_, _) => onPick(sceneIndex);
        list.Add((wrap, bar, lead, titleBlock));
        return wrap;
    }
}
