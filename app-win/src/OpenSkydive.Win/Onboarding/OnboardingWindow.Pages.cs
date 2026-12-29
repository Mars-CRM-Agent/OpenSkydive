using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.Win.Onboarding;

/// <summary>
/// The onboarding pages that live in their own classes, and the edition that picks between sign-in and
/// connecting your own model (macOS OnboardingView.choose).
/// </summary>
public sealed partial class OnboardingWindow
{
    /// <summary>Saves the edition and shows its page: sign-in for Convenient, connect a model for Geek.</summary>
    private void ChooseEdition(string edition)
    {
        AppPrefs.Shared.Edition = edition;
        AppPrefs.Shared.Save();
        GoToPage(PageAccount);
    }

    private UIElement BuildEditionPage() =>
        OnboardingEditionPage.Build(_fit, AppPrefs.Shared.Edition, ChooseEdition);

    private UIElement BuildGeekPage() =>
        OnboardingGeekPage.Build(_fit, onContinue: () => GoToPage(PageSetup), onOpenModel: _onOpenModel);

    private UIElement BuildAccountPage()
    {
        _accountPage = new OnboardingAccountPage(
            _fit,
            DispatcherQueue,
            onContinue: () => GoToPage(PageSetup),
            onSkip: () => ChooseEdition("geek"),
            onOpenAccountSettings: _onOpenAccount);
        return _accountPage.Element;
    }

    private UIElement BuildSetupPage() =>
        OnboardingSetupPage.Build(_fit, onContinue: () => GoToPage(PageVoice), onLater: () => GoToPage(PageVoice));

    private UIElement BuildVoicePage()
    {
        _voicePage = new OnboardingVoicePage(
            _fit,
            DispatcherQueue,
            onGoToAccount: () => ChooseEdition("convenient"),
            onContinue: () => GoToPage(PageShortcuts),
            onSkip: () => GoToPage(PageShortcuts));
        return _voicePage.Element;
    }

    /// <summary>"‹ Back" at the top left, under the caption: one page back.</summary>
    private static Button MakeBackButton(Action onClick)
    {
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 4, VerticalAlignment = VerticalAlignment.Center };
        row.Children.Add(new FontIcon { Glyph = "\uE76B", FontSize = 11, Foreground = new SolidColorBrush(Colors.White), VerticalAlignment = VerticalAlignment.Center });
        row.Children.Add(new TextBlock { Text = Loc.T("Onb_Back"), FontSize = 13, FontWeight = Microsoft.UI.Text.FontWeights.Medium, Foreground = new SolidColorBrush(Colors.White) });
        var face = new Border
        {
            MinHeight = BackHeight,
            CornerRadius = new CornerRadius(13),
            Padding = new Thickness(10, 0, 12, 0),
            Background = new SolidColorBrush(Color.FromArgb(20, 255, 255, 255)),
            HorizontalAlignment = HorizontalAlignment.Left,
            VerticalAlignment = VerticalAlignment.Top,
            Margin = new Thickness(40, 38, 0, 0),
            Child = row
        };
        var btn = MakeAccessibleButton(face, Loc.T("Onb_Back"), onClick);
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetAutomationId(btn, "onboarding-back");
        return btn;
    }
}
