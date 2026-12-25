using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.Win.Onboarding;

/// <summary>
/// Onboarding page 2: choose how to start. Convenient signs in for the hosted model (OnboardingAccountPage); Geek runs
/// a model the user deploys and connects (OnboardingGeekPage). Same layout and copy as macOS OnboardingEdition.swift
/// and the Figma OB flow ("01 体验选择").
/// </summary>
internal static class OnboardingEditionPage
{
    public static UIElement Build(OnboardingFit fit, string current, Action<string> choose)
    {
        var cards = new Grid { ColumnSpacing = 24, VerticalAlignment = VerticalAlignment.Top };
        cards.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        cards.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        var convenient = MakeCard(fit, "convenient", current, Loc.T("Edition_Convenient"), Loc.T("Onb_EditionConvenientBody"),
            [Loc.T("Onb_EditionConvenientEx1"), Loc.T("Onb_EditionConvenientEx2"), Loc.T("Onb_EditionConvenientEx3")],
            Loc.T("Onb_EditionConvenientNext"), choose);
        var geek = MakeCard(fit, "geek", current, Loc.T("Edition_Geek"), Loc.T("Onb_EditionGeekBody"),
            [Loc.T("Onb_EditionGeekEx1"), Loc.T("Onb_EditionGeekEx2"), Loc.T("Onb_EditionGeekEx3")],
            Loc.T("Onb_EditionGeekNext"), choose);
        Grid.SetColumn(geek, 1);
        cards.Children.Add(convenient);
        cards.Children.Add(geek);
        return OnboardingWindow.MakeFramedPage(fit, OnboardingWindow.MakeHeader(fit, Loc.T("Onb_EditionTitle"), Loc.T("Onb_EditionSubtitle")), cards, footer: null, rowSpacing: 28, bottom: 36);
    }

    private static Button MakeCard(OnboardingFit fit, string id, string current, string title, string body, string[] examples, string next, Action<string> choose)
    {
        var chosen = id == current;
        var stack = fit.Set(new StackPanel(), s => s.Spacing = fit.Of(10, 5));

        var head = new Grid();
        head.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        head.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var label = fit.Set(new TextBlock { Text = title, FontWeight = Microsoft.UI.Text.FontWeights.Bold, Foreground = new SolidColorBrush(Colors.White), TextWrapping = TextWrapping.Wrap }, t => t.FontSize = fit.Of(26, 20));
        var name = chosen ? OnboardingWindow.MakeRow(8, 0, label, MakeTag(Loc.T("Onb_EditionCurrent"))) : OnboardingWindow.MakeRow(8, 0, label);
        name.VerticalAlignment = VerticalAlignment.Center;
        head.Children.Add(name);
        var arrow = new Border
        {
            CornerRadius = new CornerRadius(22),
            Background = new SolidColorBrush(OnboardingWindow.Accent),
            Child = new FontIcon { Glyph = "\uE72A", FontSize = 16, IsTextScaleFactorEnabled = false, Foreground = new SolidColorBrush(Colors.White), HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center }
        };
        fit.Set(arrow, a => a.Width = a.Height = fit.Of(44, 34));
        Grid.SetColumn(arrow, 1);
        head.Children.Add(arrow);
        stack.Children.Add(head);

        stack.Children.Add(new TextBlock { Text = body, FontSize = 14, Foreground = new SolidColorBrush(OnboardingWindow.Secondary), TextWrapping = TextWrapping.Wrap });
        stack.Children.Add(new TextBlock { Text = Loc.T("Onb_EditionExamples"), FontSize = 12, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, Foreground = new SolidColorBrush(OnboardingWindow.Secondary), Margin = new Thickness(0, 2, 0, 0) });
        foreach (var ex in examples) stack.Children.Add(MakeExample(ex));
        stack.Children.Add(new TextBlock { Text = next, FontSize = 13, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, Foreground = new SolidColorBrush(OnboardingWindow.Accent), TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 4, 0, 0) });

        var face = fit.Set(new Border
        {
            CornerRadius = new CornerRadius(18),
            Background = new SolidColorBrush(Color.FromArgb(18, 255, 255, 255)),
            BorderBrush = new SolidColorBrush(chosen ? Color.FromArgb(204, OnboardingWindow.Accent.R, OnboardingWindow.Accent.G, OnboardingWindow.Accent.B) : Color.FromArgb(26, 255, 255, 255)),
            BorderThickness = new Thickness(chosen ? 1.5 : 1),
            HorizontalAlignment = HorizontalAlignment.Stretch,
            VerticalAlignment = VerticalAlignment.Top,
            Child = stack
        }, f => f.Padding = new Thickness(fit.Of(24, 14)));
        var btn = OnboardingWindow.MakeAccessibleButton(face, title, () => choose(id));
        btn.HorizontalAlignment = HorizontalAlignment.Stretch;
        btn.HorizontalContentAlignment = HorizontalAlignment.Stretch;
        AutomationProperties.SetAutomationId(btn, "edition-" + id);
        return btn;
    }

    /// <summary>A quoted example of what to ask, as in the Figma "用途示例" strip.</summary>
    private static Border MakeExample(string text)
    {
        var row = OnboardingWindow.MakeRow(8, 1,
            new TextBlock { Text = "“", FontSize = 15, FontWeight = Microsoft.UI.Text.FontWeights.Bold, Foreground = new SolidColorBrush(OnboardingWindow.Accent) },
            new TextBlock { Text = text, FontSize = 13, Foreground = new SolidColorBrush(Colors.White), TextWrapping = TextWrapping.Wrap, VerticalAlignment = VerticalAlignment.Center });
        row.VerticalAlignment = VerticalAlignment.Center;
        return new Border
        {
            MinHeight = 34, CornerRadius = new CornerRadius(9), Padding = new Thickness(12, 3, 12, 3),
            Background = new SolidColorBrush(Color.FromArgb(15, 255, 255, 255)), Child = row
        };
    }

    /// <summary>A small neutral tag: "Geek edition" beside a feature the user sets up, "Current" on the chosen edition.</summary>
    internal static Border MakeTag(string text) => new()
    {
        MinHeight = 20, CornerRadius = new CornerRadius(10), Padding = new Thickness(8, 0, 8, 0),
        Background = new SolidColorBrush(Color.FromArgb(31, 255, 255, 255)),
        BorderBrush = new SolidColorBrush(Color.FromArgb(46, 255, 255, 255)), BorderThickness = new Thickness(1),
        VerticalAlignment = VerticalAlignment.Center,
        Child = new TextBlock { Text = text, FontSize = 11, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, Foreground = new SolidColorBrush(Colors.White), VerticalAlignment = VerticalAlignment.Center }
    };
}
