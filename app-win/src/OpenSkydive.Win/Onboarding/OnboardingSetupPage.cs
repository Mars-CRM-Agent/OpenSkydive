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
    public static UIElement Build(OnboardingFit fit, Action onContinue, Action onLater)
    {
        var leftIcon = new FontIcon { Glyph = "\uE720", FontSize = 48, IsTextScaleFactorEnabled = false, Foreground = new SolidColorBrush(OnboardingWindow.Ember), HorizontalAlignment = HorizontalAlignment.Center };
        var leftTitle = new TextBlock { Text = Loc.T("Onb_ReqTitle"), FontSize = 20, TextWrapping = TextWrapping.Wrap, TextAlignment = TextAlignment.Center, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, Foreground = new SolidColorBrush(Colors.White), HorizontalAlignment = HorizontalAlignment.Center };
        var leftNote = new TextBlock { Text = Loc.T("Onb_SetupLeftNote"), FontSize = 13, Foreground = new SolidColorBrush(OnboardingWindow.Secondary), TextWrapping = TextWrapping.Wrap, TextAlignment = TextAlignment.Center };

        var leftCard = fit.Set(new Border
        {
            CornerRadius = new CornerRadius(18),
            Background = new SolidColorBrush(Color.FromArgb(18, 255, 255, 255)),
            BorderBrush = new SolidColorBrush(Color.FromArgb(26, 255, 255, 255)),
            BorderThickness = new Thickness(1),
            VerticalAlignment = VerticalAlignment.Center,
            Child = new StackPanel
            {
                Spacing = 14,
                VerticalAlignment = VerticalAlignment.Center,
                HorizontalAlignment = HorizontalAlignment.Center,
                Children = { leftIcon, leftTitle, leftNote }
            }
        }, c => (c.MinHeight, c.Padding) = (fit.Of(420, 0), new Thickness(fit.Of(28, 18))));

        var rowsStack = new StackPanel { Spacing = 0 };
        var card = fit.Set(new Border
        {
            Background = new SolidColorBrush(Color.FromArgb(18, 255, 255, 255)),
            BorderBrush = new SolidColorBrush(Color.FromArgb(26, 255, 255, 255)),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(18),
            Child = rowsStack
        }, c => c.Margin = new Thickness(0, fit.Of(20, 12), 0, fit.Of(14, 10)));

        var continueBtn = OnboardingWindow.MakePrimaryButton(fit, Loc.T("Onb_Continue"), wide: true, onContinue);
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
        // Sits on the bright glow (page centre 0.55), so it gets the opaque backing, as on macOS.
        footer.Children.Add(OnboardingWindow.MakeSecondaryLink(Loc.T("Onb_SetUpLater"), onLater, backed: true));
        return OnboardingWindow.MakeSplitPage(fit, leftCard,
            [OnboardingWindow.MakeSplitHead(fit, Loc.T("Onb_GiveHand"), Loc.T("Onb_ReqSubtitle")), card], footer);
    }
}
