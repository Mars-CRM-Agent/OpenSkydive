using System.Diagnostics;
using Microsoft.UI;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.Win.Onboarding;

/// <summary>
/// Onboarding page 3 (index 2) for the Convenient edition: Sign in with MarsDataAI for the 30-day 2,000-credit free trial,
/// hosted default model (Mars-2.0 Flare) and Mars Voice. "Use my own model" switches to the Geek edition (OnboardingGeekPage).
/// </summary>
internal sealed class OnboardingAccountPage : IDisposable
{
    private readonly DispatcherQueue _dispatcher;
    private readonly Action _onContinue;
    private readonly Action _onSkip;
    private readonly Action? _onOpenAccountSettings;
    private readonly StackPanel _statusCardBody = new() { Spacing = 10 };
    private readonly StackPanel _footerHost = new() { Spacing = 4 };
    private AccountStatus _status = AccountStatus.SignedOut;
    private string? _error;
    private bool _loading = true;
    private bool _waitingBrowser;
    private bool _disposed;

    public UIElement Element { get; }

    public OnboardingAccountPage(
        DispatcherQueue dispatcher,
        Action onContinue,
        Action onSkip,
        Action? onOpenAccountSettings)
    {
        _dispatcher = dispatcher;
        _onContinue = onContinue;
        _onSkip = onSkip;
        _onOpenAccountSettings = onOpenAccountSettings;

        var cols = new Grid { Padding = new Thickness(48, 90, 48, 28), ColumnSpacing = 48 };
        cols.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(440) });
        cols.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(450) });

        var leftCard = BuildBenefitsCard();
        Grid.SetColumn(leftCard, 0);
        cols.Children.Add(leftCard);

        var right = new Grid();
        right.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        right.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        right.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

        var head = new StackPanel { Spacing = 10 };
        head.Children.Add(new TextBlock
        {
            Text = Loc.T("Onb_AccountTitle"),
            FontSize = 36,
            FontWeight = Microsoft.UI.Text.FontWeights.Bold,
            Foreground = OnboardingWindow.MakeHeadlineBrush(),
            TextWrapping = TextWrapping.Wrap
        });
        head.Children.Add(new TextBlock
        {
            Text = Loc.T("Onb_AccountSubtitle"),
            FontSize = 14,
            Foreground = new SolidColorBrush(OnboardingWindow.Secondary),
            TextWrapping = TextWrapping.Wrap
        });
        Grid.SetRow(head, 0);
        right.Children.Add(head);

        var statusCard = new Border
        {
            Margin = new Thickness(0, 22, 0, 16),
            VerticalAlignment = VerticalAlignment.Top,
            Background = new SolidColorBrush(Color.FromArgb(18, 255, 255, 255)),
            BorderBrush = new SolidColorBrush(Color.FromArgb(26, 255, 255, 255)),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(18),
            Padding = new Thickness(18, 16, 18, 16),
            Child = _statusCardBody
        };
        Grid.SetRow(statusCard, 1);
        right.Children.Add(statusCard);

        Grid.SetRow(_footerHost, 2);
        right.Children.Add(_footerHost);

        Grid.SetColumn(right, 1);
        cols.Children.Add(right);
        Element = cols;

        RenderState();
        _ = LoadAsync();
    }

    private static Border BuildBenefitsCard()
    {
        var items = new StackPanel { Spacing = 16, VerticalAlignment = VerticalAlignment.Center };
        items.Children.Add(OnboardingWindow.MakeTrialPill(Loc.T("Onb_TrialPillTitle")));
        items.Children.Add(MakeBenefitRow("\uE823", Loc.T("Onb_BenefitTrialTitle"), Loc.T("Onb_BenefitTrialBody")));
        items.Children.Add(MakeBenefitRow("\uE950", Loc.T("Onb_BenefitModelTitle"), Loc.T("Onb_BenefitModelBody")));
        items.Children.Add(MakeBenefitRow("\uE720", Loc.T("Onb_BenefitVoiceTitle"), Loc.T("Onb_BenefitVoiceBody")));

        return new Border
        {
            Width = 440,
            Height = 420,
            CornerRadius = new CornerRadius(18),
            Background = new SolidColorBrush(Color.FromArgb(18, 255, 255, 255)),
            BorderBrush = new SolidColorBrush(Color.FromArgb(26, 255, 255, 255)),
            BorderThickness = new Thickness(1),
            Padding = new Thickness(28),
            VerticalAlignment = VerticalAlignment.Center,
            Child = items
        };
    }

    internal static Grid MakeBenefitRow(string glyph, string title, string body)
    {
        var g = new Grid { ColumnSpacing = 14 };
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

        var tile = new Border
        {
            Width = 40,
            Height = 40,
            CornerRadius = new CornerRadius(11),
            Background = new SolidColorBrush(Color.FromArgb(26, 255, 255, 255)),
            VerticalAlignment = VerticalAlignment.Top,
            Child = new FontIcon { Glyph = glyph, FontSize = 18, Foreground = new SolidColorBrush(Colors.White) }
        };
        g.Children.Add(tile);

        var text = new StackPanel { Spacing = 3 };
        text.Children.Add(new TextBlock { Text = title, FontSize = 15, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, Foreground = new SolidColorBrush(Colors.White) });
        text.Children.Add(new TextBlock { Text = body, FontSize = 12, Foreground = new SolidColorBrush(OnboardingWindow.Secondary), TextWrapping = TextWrapping.Wrap });
        Grid.SetColumn(text, 1);
        g.Children.Add(text);
        return g;
    }

    private async Task LoadAsync()
    {
        _loading = true;
        _error = null;
        RenderOnUi();
        try
        {
            _status = await AccountClient.Status();
            if (_status.SignedIn)
            {
                try { _status = await AccountClient.Refresh(); } catch { }
                MarsVoice.Refresh();
            }
        }
        catch (Exception e) { _error = e.Message; }
        _loading = false;
        RenderOnUi();
    }

    private async Task SignInAsync()
    {
        _error = null;
        _waitingBrowser = true;
        RenderOnUi();
        try
        {
            var url = await AccountClient.LoginUrl("onboarding");
            Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            for (var i = 0; i < 300 && _waitingBrowser && !_disposed; i++)
            {
                await Task.Delay(2000);
                AccountStatus s;
                try { s = await AccountClient.Status(); } catch { continue; }
                if (!s.SignedIn) continue;
                _status = s;
                _waitingBrowser = false;
                MarsVoice.Refresh();
                RenderOnUi();
                return;
            }
        }
        catch (Exception e)
        {
            _error = e.Message;
        }
        _waitingBrowser = false;
        RenderOnUi();
    }

    private void RenderOnUi()
    {
        if (_disposed) return;
        _dispatcher.TryEnqueue(() => { if (!_disposed) RenderState(); });
    }

    private void RenderState()
    {
        _statusCardBody.Children.Clear();
        _footerHost.Children.Clear();

        if (_loading)
        {
            _statusCardBody.Children.Add(new TextBlock { Text = Loc.T("Onb_AccountChecking"), FontSize = 14, Foreground = new SolidColorBrush(OnboardingWindow.Secondary) });
        }
        else if (_status.SignedIn)
        {
            var top = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
            top.Children.Add(new FontIcon { Glyph = "\uE73E", FontSize = 16, Foreground = new SolidColorBrush(WindowChrome.StatusGreen) });
            top.Children.Add(new TextBlock { Text = _status.Email ?? Loc.T("Onb_AccountSignedIn"), FontSize = 15, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, Foreground = new SolidColorBrush(Colors.White) });
            _statusCardBody.Children.Add(top);

            var planSummary = FormatPlanSummary(_status);
            _statusCardBody.Children.Add(new TextBlock { Text = planSummary, FontSize = 13, Foreground = new SolidColorBrush(WindowChrome.StatusGreen), TextWrapping = TextWrapping.Wrap });

            if (_status.HostedModel is null)
            {
                _statusCardBody.Children.Add(new TextBlock { Text = Loc.T("Onb_AccountNoPlanWarn"), FontSize = 12, Foreground = new SolidColorBrush(OnboardingWindow.Accent), TextWrapping = TextWrapping.Wrap });
                if (_onOpenAccountSettings is not null)
                    _statusCardBody.Children.Add(OnboardingWindow.MakeActionPill(Loc.T("Account_ChoosePlan"), _onOpenAccountSettings));
            }
            else
            {
                _statusCardBody.Children.Add(new TextBlock { Text = Loc.T("Onb_AccountReadyNote"), FontSize = 12, Foreground = new SolidColorBrush(OnboardingWindow.Secondary), TextWrapping = TextWrapping.Wrap });
            }

            _footerHost.Children.Add(OnboardingWindow.MakePrimaryButton(Loc.T("Onb_Continue"), wide: true, _onContinue));
            return;
        }
        else if (_waitingBrowser)
        {
            _statusCardBody.Children.Add(new TextBlock { Text = Loc.T("Onb_AccountWaitingTitle"), FontSize = 15, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, Foreground = new SolidColorBrush(Colors.White) });
            _statusCardBody.Children.Add(new TextBlock { Text = Loc.T("Onb_AccountWaitingBody"), FontSize = 12, Foreground = new SolidColorBrush(OnboardingWindow.Secondary), TextWrapping = TextWrapping.Wrap });
            var cancelRow = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, Margin = new Thickness(0, 4, 0, 0) };
            cancelRow.Children.Add(OnboardingWindow.MakeActionPill(Loc.T("Voice_Cancel"), () => { _waitingBrowser = false; RenderState(); }, accent: false));
            _statusCardBody.Children.Add(cancelRow);
        }
        else
        {
            _statusCardBody.Children.Add(new TextBlock { Text = Loc.T("Onb_AccountSignedOutTitle"), FontSize = 15, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, Foreground = new SolidColorBrush(Colors.White) });
            _statusCardBody.Children.Add(new TextBlock { Text = Loc.T("Onb_AccountSignedOutBody"), FontSize = 12, Foreground = new SolidColorBrush(OnboardingWindow.Secondary), TextWrapping = TextWrapping.Wrap });
        }

        if (_error is not null)
        {
            _statusCardBody.Children.Add(new TextBlock { Text = _error, FontSize = 12, Foreground = new SolidColorBrush(OnboardingWindow.Accent), TextWrapping = TextWrapping.Wrap });
            _statusCardBody.Children.Add(OnboardingWindow.MakeActionPill(Loc.T("Update_Retry"), () => _ = LoadAsync()));
        }

        var signInBtn = OnboardingWindow.MakePrimaryButton(
            Loc.T(_waitingBrowser ? "Account_Waiting" : "Onb_SignInAction"), wide: true, () => _ = SignInAsync());
        signInBtn.IsEnabled = !_waitingBrowser && !_loading;
        _footerHost.Children.Add(signInBtn);
        _footerHost.Children.Add(OnboardingWindow.MakeSecondaryLink(Loc.T("Onb_UseOwnModel"), _onSkip));
    }

    private static string FormatPlanSummary(AccountStatus s)
    {
        if (s.Plan is null) return Loc.T("Account_NoPlan");
        var remaining = s.CreditsLimit is > 0 && s.CreditsUsed is >= 0
            ? Math.Max(0, Math.Round(s.CreditsLimit.Value - s.CreditsUsed.Value, 0))
            : (double?)null;
        if (s.Plan == "trial")
            return remaining is { } rem
                ? Loc.Format("Onb_AccountTrialCredits", rem, Math.Round(s.CreditsLimit!.Value, 0))
                : Loc.T("Account_FreeTrial");
        return remaining is { } r
            ? Loc.Format("Onb_AccountPlanCredits", s.Plan, r, Math.Round(s.CreditsLimit!.Value, 0))
            : s.Plan;
    }

    public void Dispose()
    {
        _disposed = true;
        _waitingBrowser = false;
    }
}
