using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.Win.Onboarding;

/// <summary>
/// Onboarding page 3 (index 2): Windows environment and microphone readiness check.
/// Verifies microphone privacy/hardware (with one-click Windows Privacy Settings link),
/// native helper, interactive desktop session and medium integrity — without asking for MCP agents.
/// </summary>
internal static class OnboardingSetupPage
{
    public static UIElement Build(Action onContinue, Action onLater)
    {
        var cols = new Grid { Padding = new Thickness(48, 90, 48, 28), ColumnSpacing = 48 };
        cols.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(440) });
        cols.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(450) });

        var leftIcon = new FontIcon { Glyph = "\uE720", FontSize = 48, Foreground = new SolidColorBrush(OnboardingWindow.Ember), HorizontalAlignment = HorizontalAlignment.Center };
        var leftTitle = new TextBlock { Text = Loc.T("Onb_ReqTitle"), FontSize = 20, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, Foreground = new SolidColorBrush(Colors.White), HorizontalAlignment = HorizontalAlignment.Center };
        var leftNote = new TextBlock { Text = Loc.T("Onb_SetupLeftNote"), FontSize = 13, Foreground = new SolidColorBrush(OnboardingWindow.Secondary), TextWrapping = TextWrapping.Wrap, TextAlignment = TextAlignment.Center };

        var leftCard = new Border
        {
            Width = 440,
            Height = 420,
            CornerRadius = new CornerRadius(18),
            Background = new SolidColorBrush(Color.FromArgb(18, 255, 255, 255)),
            BorderBrush = new SolidColorBrush(Color.FromArgb(26, 255, 255, 255)),
            BorderThickness = new Thickness(1),
            Padding = new Thickness(28),
            VerticalAlignment = VerticalAlignment.Center,
            Child = new StackPanel
            {
                Spacing = 14,
                VerticalAlignment = VerticalAlignment.Center,
                HorizontalAlignment = HorizontalAlignment.Center,
                Children = { leftIcon, leftTitle, leftNote }
            }
        };
        Grid.SetColumn(leftCard, 0);
        cols.Children.Add(leftCard);

        var right = new Grid();
        right.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        right.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        right.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

        var head = new StackPanel { Spacing = 10 };
        head.Children.Add(new TextBlock { Text = Loc.T("Onb_GiveHand"), FontSize = 36, FontWeight = Microsoft.UI.Text.FontWeights.Bold, Foreground = OnboardingWindow.MakeHeadlineBrush(), TextWrapping = TextWrapping.Wrap });
        head.Children.Add(new TextBlock { Text = Loc.T("Onb_ReqSubtitle"), FontSize = 14, Foreground = new SolidColorBrush(OnboardingWindow.Secondary), TextWrapping = TextWrapping.Wrap });
        Grid.SetRow(head, 0);
        right.Children.Add(head);

        var rowsStack = new StackPanel { Spacing = 0 };
        var card = new Border
        {
            Margin = new Thickness(0, 20, 0, 14),
            VerticalAlignment = VerticalAlignment.Top,
            Background = new SolidColorBrush(Color.FromArgb(18, 255, 255, 255)),
            BorderBrush = new SolidColorBrush(Color.FromArgb(26, 255, 255, 255)),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(18),
            Child = rowsStack
        };
        Grid.SetRow(card, 1);
        right.Children.Add(card);

        var continueBtn = OnboardingWindow.MakePrimaryButton(Loc.T("Onb_Continue"), wide: true, onContinue);
        continueBtn.IsEnabled = false;

        async Task RefreshAsync()
        {
            rowsStack.Children.Clear();
            var r = await RequirementsChecker.CheckAsync();

            var micDetail = r.MicScripted
                ? Loc.T("Req_MicReady")
                : !r.MicPrivacyAllowed
                    ? Loc.T("Req_MicPrivacyOff")
                    : !r.MicDeviceFound
                        ? Loc.T("Req_MicNoDevice")
                        : Loc.T("Req_MicReady");
            var micActionLabel = !r.MicPrivacyAllowed ? Loc.T("Req_OpenMicSettings") : Loc.T("Requirements_Recheck");
            Action micAction = !r.MicPrivacyAllowed
                ? () => { RequirementsChecker.OpenMicrophoneSettings(); _ = RefreshAsync(); }
                : () => _ = RefreshAsync();

            OnboardingWindow.AddApprovalRow(rowsStack, "\uE720", Loc.T("Req_Microphone"), r.MicReady,
                micDetail, micActionLabel, micAction, divider: false);
            OnboardingWindow.AddApprovalRow(rowsStack, "\uE7F4", Loc.T("Req_Helper"), r.HelperFound,
                r.HelperFound ? (r.HelperAnswers ? Loc.T("Req_HelperAnswering") : r.HelperPath) : Loc.T("Req_HelperMissing"),
                Loc.T("Requirements_Recheck"), () => _ = RefreshAsync(), divider: true);
            OnboardingWindow.AddApprovalRow(rowsStack, "\uE7F8", Loc.T("Req_Session"), r.InteractiveSession,
                r.InteractiveSession ? Loc.Format("Req_SessionOk", r.SessionId) : Loc.T("Req_SessionFail"),
                Loc.T("Requirements_Recheck"), () => _ = RefreshAsync(), divider: true);
            var integrityDetail = string.Equals(r.IntegrityLevel, "medium", StringComparison.OrdinalIgnoreCase)
                ? Loc.T("Req_IntegrityOk")
                : string.Equals(r.IntegrityLevel, "high", StringComparison.OrdinalIgnoreCase)
                    ? Loc.T("Req_IntegrityElevated")
                    : Loc.Format("Req_IntegrityWarn", r.IntegrityLevel);
            OnboardingWindow.AddApprovalRow(rowsStack, "\uE72E", Loc.T("Req_Integrity"), r.NormalIntegrity,
                integrityDetail,
                Loc.T("Requirements_Recheck"), () => _ = RefreshAsync(), divider: true);

            if (r.VoiceReady)
            {
                leftIcon.Glyph = "\uE73E";
                leftIcon.Foreground = new SolidColorBrush(WindowChrome.StatusGreen);
                leftTitle.Text = Loc.T("Onb_ReqTitle");
                leftNote.Text = Loc.T("Onb_SetupAllReadyNote");
            }
            else if (r.AllReady && !r.MicReady)
            {
                leftIcon.Glyph = "\uE720";
                leftIcon.Foreground = new SolidColorBrush(OnboardingWindow.Accent);
                leftTitle.Text = Loc.T("Onb_SetupMicNeededTitle");
                leftNote.Text = !r.MicPrivacyAllowed ? Loc.T("Req_MicPrivacyOff") : Loc.T("Req_MicNoDevice");
            }
            else
            {
                leftIcon.Glyph = "\uE7BA";
                leftIcon.Foreground = new SolidColorBrush(OnboardingWindow.Accent);
                leftTitle.Text = Loc.T("Onb_SetupFixNeededTitle");
                leftNote.Text = Loc.T("Onb_SetupFixNeededNote");
            }

            // Allow continuing once the desktop environment is ready (typing still works if mic is absent).
            continueBtn.IsEnabled = r.AllReady;
        }
        _ = RefreshAsync();

        var footer = new StackPanel { Spacing = 2 };
        footer.Children.Add(continueBtn);
        footer.Children.Add(OnboardingWindow.MakeSecondaryLink(Loc.T("Onb_SetUpLater"), onLater));
        Grid.SetRow(footer, 2);
        right.Children.Add(footer);

        Grid.SetColumn(right, 1);
        cols.Children.Add(right);
        return cols;
    }
}
