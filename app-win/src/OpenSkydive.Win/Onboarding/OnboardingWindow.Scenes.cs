using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.Win.Onboarding;

/// <summary>The first and the last page: three rows that light up in turn beside a live demo.</summary>
public sealed partial class OnboardingWindow
{
    private Grid BuildWelcomePage()
    {
        _welcomeDemo = new WelcomeDemoView();
        var footer = MakeFooter(
            MakeTrialPill(Loc.T("Onb_FreeTrialBadge")),
            MakePrimaryButton(_fit, Loc.T("Onb_GetStarted"), wide: false, () => GoToPage(PageEdition)));
        return BuildScenePage(Loc.T("Onb_WelcomeTitle"), Loc.T("Onb_WelcomeSubtitle"),
        [
            AddSceneRow(MakeFeatureGlyph(0), Loc.T("Onb_Feature1"), 0),
            AddSceneRow(MakeFeatureGlyph(1), Loc.T("Onb_Feature2"), 1),
            AddSceneRow(MakeFeatureGlyph(2), Loc.T("Onb_Feature3"), 2)
        ], _welcomeDemo.Element, footer);
    }

    private Grid BuildShortcutsPage()
    {
        var prefs = AppPrefs.Shared;
        _shortcutsDemo = new ShortcutsDemoView();
        Button? mcpLink = null;
        if (_onOpenAgents is not null)
        {
            mcpLink = MakeSecondaryLink(Loc.T("Onb_AdvancedMcpLink"), () =>
            {
                _onFinish();
                _onOpenAgents();
            });
            mcpLink.HorizontalAlignment = HorizontalAlignment.Left;
        }
        var footer = MakeFooter(mcpLink, MakePrimaryButton(_fit, Loc.T("Onb_StartUsing"), wide: false, _onFinish));
        return BuildScenePage(Loc.T("Onb_ShortcutsTitle"), Loc.T("Onb_ShortcutsSubtitle"),
        [
            // Only the launcher stands out (OnboardingWindow.ShortcutRows.cs); the voice and stop keys are small rows.
            MakeLauncherCard(_fit, ActiveHotkeys.LauncherDisplay, () => _demoTime = 0),
            MakeMinorKeyRow(_fit, ActiveHotkeys.VoiceKeyLabel(prefs.VoiceKey), Loc.T("Onb_KeyVoice"), () => _demoTime = 4.0),
            MakeMinorKeyRow(_fit, ActiveHotkeys.StopDisplay, Loc.T("Onb_KeyStop"), () => _demoTime = 8.0)
        ], _shortcutsDemo.Element, footer);
    }

    private Grid BuildScenePage(string title, string subtitle, Border[] scenes, FrameworkElement demo, Grid footer)
    {
        // At the design width the demo leaves the rows their 380 DIP; a smaller demo gives them the rest.
        var mid = _fit.Set(new Grid { VerticalAlignment = VerticalAlignment.Center }, g => g.ColumnSpacing = _fit.Of(44, 24));
        mid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        mid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var rows = _fit.Set(new StackPanel { VerticalAlignment = VerticalAlignment.Center }, s => s.Spacing = _fit.Of(6, 2));
        foreach (var scene in scenes) rows.Children.Add(scene);
        mid.Children.Add(rows);
        var picture = _fit.Picture(demo);
        Grid.SetColumn(picture, 1);
        mid.Children.Add(picture);
        UpdateSceneRows(0);
        return MakeFramedPage(_fit, MakeHeader(_fit, title, subtitle), mid, footer, rowSpacing: 20, bottom: 36);
    }

    private Border AddSceneRow(FrameworkElement lead, string title, int sceneIndex, double textMaxWidth = double.PositiveInfinity) =>
        CreateSceneRow(_fit, _sceneRows, lead, title, sceneIndex, textMaxWidth, idx => _demoTime = idx * 4.0);

    /// <summary>A quiet item on the left that may wrap, the main button on the right.</summary>
    internal static Grid MakeFooter(FrameworkElement? left, Button main)
    {
        var footer = new Grid { ColumnSpacing = 0 };
        footer.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        footer.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        if (left is not null)
        {
            left.VerticalAlignment = VerticalAlignment.Center;
            left.Margin = new Thickness(left.Margin.Left, left.Margin.Top, 16, left.Margin.Bottom);
            footer.Children.Add(left);
        }
        Grid.SetColumn(main, 1);
        footer.Children.Add(main);
        return footer;
    }

    /// <summary>Header and body share what the footer leaves, the body centred in it; both scroll when that is too little.</summary>
    internal static Grid MakeFramedPage(OnboardingFit fit, FrameworkElement header, FrameworkElement body, FrameworkElement? footer, double rowSpacing, double bottom)
    {
        var content = fit.Set(new Grid(), g => g.RowSpacing = fit.Of(rowSpacing, 10));
        content.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        content.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        content.Children.Add(header);
        Grid.SetRow(body, 1);
        content.Children.Add(body);

        var page = fit.Set(new Grid(), g => (g.Padding, g.RowSpacing) = (fit.Page(86, bottom), fit.Of(rowSpacing, 10)));
        page.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        page.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        page.Children.Add(fit.Scroller(content));
        if (footer is not null)
        {
            Grid.SetRow(footer, 1);
            page.Children.Add(footer);
        }
        return page;
    }

    /// <summary>The setup pages: a card on the left, headline, details and the main button on the right.</summary>
    internal static Grid MakeSplitPage(OnboardingFit fit, FrameworkElement card, FrameworkElement[] details, FrameworkElement footer)
    {
        // The two columns and their gap are wider than a 48 DIP margin leaves, so the right margin is 14.
        var page = fit.Set(new Grid(), g => (g.Padding, g.ColumnSpacing) = (fit.Page(90, 28, right: 14), fit.Across(48)));
        foreach (var width in new double[] { 440, 450 })
            page.ColumnDefinitions.Add(fit.Set(new ColumnDefinition(), c => c.Width = new GridLength(fit.Across(width))));
        page.Children.Add(fit.Scroller(card));

        var right = new Grid();
        right.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        right.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        var column = new StackPanel();
        foreach (var part in details) column.Children.Add(part);
        right.Children.Add(fit.Scroller(column));
        Grid.SetRow(footer, 1);
        right.Children.Add(footer);
        Grid.SetColumn(right, 1);
        page.Children.Add(right);
        return page;
    }

    /// <summary>The headline and the line under it on a setup page.</summary>
    internal static StackPanel MakeSplitHead(OnboardingFit fit, string title, string subtitle)
    {
        var head = fit.Set(new StackPanel(), s => s.Spacing = fit.Of(10, 6));
        head.Children.Add(fit.Set(new TextBlock { Text = title, FontWeight = Microsoft.UI.Text.FontWeights.Bold, Foreground = MakeHeadlineBrush(), TextWrapping = TextWrapping.Wrap }, t => t.FontSize = fit.Of(36, 26)));
        head.Children.Add(new TextBlock { Text = subtitle, FontSize = 14, Foreground = new Microsoft.UI.Xaml.Media.SolidColorBrush(Secondary), TextWrapping = TextWrapping.Wrap });
        return head;
    }
}
