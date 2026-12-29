using System.Diagnostics;
using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.Win.Onboarding;

/// <summary>
/// Onboarding page 3 for the Geek edition: says plainly that this edition runs on a model the user deploys and
/// connects (a local model or a relay), what that needs, where to set it up (Settings › Model) and the guide
/// (docs/models.md). Back (top left) returns to the edition choice. Same copy as macOS OnboardingGeek.swift.
/// </summary>
internal static class OnboardingGeekPage
{
    private const string GuideUrl = "https://github.com/Mars-CRM-Agent/OpenSkydive/blob/main/docs/models.md";

    public static UIElement Build(OnboardingFit fit, Action onContinue, Action? onOpenModel)
    {
        var steps = fit.Set(new StackPanel(), s => s.Spacing = fit.Of(14, 9));
        steps.Children.Add(MakeStep(1, Loc.T("Onb_GeekStep1Title"), Loc.T("Onb_GeekStep1Body")));
        steps.Children.Add(MakeStep(2, Loc.T("Onb_GeekStep2Title"), Loc.T("Onb_GeekStep2Body")));
        steps.Children.Add(MakeStep(3, Loc.T("Onb_GeekStep3Title"), Loc.T("Onb_GeekStep3Body")));
        var actions = new WrapRow { Spacing = 10, Margin = new Thickness(0, 2, 0, 0) };
        if (onOpenModel is not null) actions.Children.Add(OnboardingWindow.MakeActionPill(Loc.T("Onb_GeekOpenModel"), onOpenModel));
        actions.Children.Add(OnboardingWindow.MakeActionPill(Loc.T("Onb_GeekGuide"), OpenGuide, accent: false));
        steps.Children.Add(actions);
        var card = fit.Set(new Border
        {
            Background = new SolidColorBrush(Color.FromArgb(18, 255, 255, 255)),
            BorderBrush = new SolidColorBrush(Color.FromArgb(26, 255, 255, 255)), BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(18), Child = steps
        }, c => (c.Margin, c.Padding) = (new Thickness(0, fit.Of(20, 12), 0, fit.Of(16, 10)), new Thickness(18, fit.Of(16, 12), 18, fit.Of(16, 12))));

        return OnboardingWindow.MakeSplitPage(fit, BuildNeedsCard(fit),
            [OnboardingWindow.MakeSplitHead(fit, Loc.T("Onb_GeekTitle"), Loc.T("Onb_GeekSubtitle")), card],
            OnboardingWindow.MakePrimaryButton(fit, Loc.T("Onb_Continue"), wide: true, onContinue));
    }

    private static Border BuildNeedsCard(OnboardingFit fit)
    {
        var items = fit.Set(new StackPanel { VerticalAlignment = VerticalAlignment.Center }, s => s.Spacing = fit.Of(16, 10));
        items.Children.Add(OnboardingWindow.MakeRow(8, 0,
            new TextBlock { Text = Loc.T("Onb_GeekNeedsTitle"), FontSize = 20, FontWeight = Microsoft.UI.Text.FontWeights.Bold, Foreground = new SolidColorBrush(Colors.White), TextWrapping = TextWrapping.Wrap },
            OnboardingEditionPage.MakeTag(Loc.T("Edition_Geek"))));
        items.Children.Add(OnboardingAccountPage.MakeBenefitRow("\uE7B3", Loc.T("Onb_GeekNeedModelTitle"), Loc.T("Onb_GeekNeedModelBody")));
        items.Children.Add(OnboardingAccountPage.MakeBenefitRow("\uE8D7", Loc.T("Onb_GeekNeedKeyTitle"), Loc.T("Onb_GeekNeedKeyBody")));
        items.Children.Add(OnboardingAccountPage.MakeBenefitRow("\uE90F", Loc.T("Onb_GeekNeedDeployTitle"), Loc.T("Onb_GeekNeedDeployBody")));
        return fit.Set(new Border
        {
            CornerRadius = new CornerRadius(18),
            Background = new SolidColorBrush(Color.FromArgb(18, 255, 255, 255)),
            BorderBrush = new SolidColorBrush(Color.FromArgb(26, 255, 255, 255)), BorderThickness = new Thickness(1),
            VerticalAlignment = VerticalAlignment.Center, Child = items
        }, c => (c.MinHeight, c.Padding) = (fit.Of(440, 0), new Thickness(fit.Of(28, 18))));
    }

    private static Grid MakeStep(int number, string title, string body)
    {
        var g = new Grid { ColumnSpacing = 12 };
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        g.Children.Add(new Border
        {
            Width = 22, Height = 22, CornerRadius = new CornerRadius(11), VerticalAlignment = VerticalAlignment.Top,
            Background = new SolidColorBrush(OnboardingWindow.Accent),
            Child = new TextBlock { Text = number.ToString(), FontSize = 12, IsTextScaleFactorEnabled = false, FontWeight = Microsoft.UI.Text.FontWeights.Bold, Foreground = new SolidColorBrush(Colors.White), HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center }
        });
        var text = new StackPanel { Spacing = 2 };
        text.Children.Add(new TextBlock { Text = title, FontSize = 14, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, Foreground = new SolidColorBrush(Colors.White), TextWrapping = TextWrapping.Wrap });
        text.Children.Add(new TextBlock { Text = body, FontSize = 12, Foreground = new SolidColorBrush(OnboardingWindow.Secondary), TextWrapping = TextWrapping.Wrap });
        Grid.SetColumn(text, 1);
        g.Children.Add(text);
        return g;
    }

    private static void OpenGuide()
    {
        try { Process.Start(new ProcessStartInfo(GuideUrl) { UseShellExecute = true }); } catch { }
    }
}
