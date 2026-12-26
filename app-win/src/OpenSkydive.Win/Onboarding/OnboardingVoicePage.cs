using Microsoft.UI;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.CommandBar;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.Win.Onboarding;

/// <summary>
/// Onboarding page 4 (index 3): Interactive first voice task.
/// Teaches the voice key and mic button, offers one reliable Windows example to watch, then the user's own task
/// in their own app (OnboardingVoicePage.OwnTask.cs), guards against idle
/// Mars Voice billing (about 0.012 credits/sec for Chinese and English, 0.08 for Japanese, Korean and Thai) with a 12 s silence auto-stop, and provides clear fallbacks.
/// </summary>
internal sealed partial class OnboardingVoicePage : IDisposable
{
    private readonly DispatcherQueue _dispatcher;
    private readonly Action _onGoToAccount;
    private readonly Action _onContinue;
    private readonly Action _onSkip;
    private readonly VoiceInput _voice;
    private readonly AgentClient _client;
    private readonly CancellationTokenSource _sseCts = new();
    private readonly DispatcherQueueTimer _idleGuard;

    private readonly LevelMeter _meter = new() { Visibility = Visibility.Collapsed };
    private readonly TextBlock _statusTitle;
    private readonly TextBlock _statusDetail;
    private readonly WrapRow _fallbackActions = new() { Spacing = 8 };
    private readonly Button _micBtn;
    private readonly Grid _typeRow;
    private readonly TextBox _typeBox;
    private readonly TextBlock _micBtnLabel;
    private readonly FontIcon _micBtnIcon;
    private readonly Button _nextBtn;

    private bool _listening;
    private bool _succeeded;
    private bool _disposed;
    private bool _hasSpeech;
    private string? _activeRunId;
    private readonly double[] _levels = [0.12, 0.12, 0.12, 0.12, 0.12];

    public UIElement Element { get; }

    public OnboardingVoicePage(
        OnboardingFit fit,
        DispatcherQueue dispatcher,
        Action onGoToAccount,
        Action onContinue,
        Action onSkip)
    {
        _dispatcher = dispatcher;
        _onGoToAccount = onGoToAccount;
        _onContinue = onContinue;
        _onSkip = onSkip;
        var baseUrl = $"http://127.0.0.1:{AppPrefs.Shared.ServicePort}";
        _voice = new VoiceInput(dispatcher);
        _client = new AgentClient(baseUrl);
        _ = _client.OnboardingSeenAsync();

        // 12-second idle guard so Mars Voice never runs idle in onboarding.
        _idleGuard = dispatcher.CreateTimer();
        _idleGuard.Interval = TimeSpan.FromSeconds(12);
        _idleGuard.IsRepeating = false;
        _idleGuard.Tick += (_, _) =>
        {
            if (!_listening || _hasSpeech) return;
            StopListening();
            SetStatus(Loc.T("Onb_VoiceIdleStopped"), Loc.T("Onb_VoiceIdleStoppedHint"), OnboardingWindow.Accent);
        };

        var voiceKeyLabel = ActiveHotkeys.VoiceKeyLabel(AppPrefs.Shared.VoiceKey);
        var mid = fit.Set(new Grid { VerticalAlignment = VerticalAlignment.Center }, g => g.ColumnSpacing = fit.Of(36, 24));
        mid.ColumnDefinitions.Add(fit.Set(new ColumnDefinition(), c => c.Width = new GridLength(fit.Across(410))));
        mid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

        var leftStack = fit.Set(new StackPanel { VerticalAlignment = VerticalAlignment.Center }, s => s.Spacing = fit.Of(10, 6));
        leftStack.Children.Add(new TextBlock
        {
            Text = Loc.T("Onb_VoiceWatchFirst"),
            TextWrapping = TextWrapping.Wrap,
            FontSize = 13,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = new SolidColorBrush(Colors.White)
        });
        leftStack.Children.Add(MakePromptCard(fit, Loc.T("Onb_Prompt1"), Loc.T("Onb_Prompt1Sub")));
        leftStack.Children.Add(BuildOwnTaskSection(fit));
        leftStack.Children.Add(new TextBlock
        {
            Text = Loc.T("Onb_VoiceBillingNote"),
            FontSize = 11,
            Foreground = new SolidColorBrush(OnboardingWindow.Secondary),
            TextWrapping = TextWrapping.Wrap,
            Margin = new Thickness(2, 4, 0, 0)
        });
        Grid.SetColumn(leftStack, 0);
        mid.Children.Add(leftStack);

        var engineName = MarsVoice.Available ? Loc.T("Voice_MarsName") : Loc.T("VoiceMenu_Windows");
        var topRow = new WrapRow { Spacing = 10 };
        topRow.Children.Add(OnboardingWindow.MakeTrialPill(engineName));
        topRow.Children.Add(OnboardingWindow.MakeKeyChip(voiceKeyLabel));

        _micBtnIcon = new FontIcon { Glyph = "\uE720", FontSize = 20, Foreground = new SolidColorBrush(Colors.White) };
        _micBtnLabel = new TextBlock { Text = Loc.T("Onb_VoiceStartBtn"), FontSize = 16, TextWrapping = TextWrapping.Wrap, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, Foreground = new SolidColorBrush(Colors.White) };
        var micFace = OnboardingWindow.MakeRow(10, 1, _micBtnIcon, _micBtnLabel);
        micFace.HorizontalAlignment = HorizontalAlignment.Center;

        _micBtn = new Button
        {
            Content = micFace,
            HorizontalAlignment = HorizontalAlignment.Stretch,
            CornerRadius = new CornerRadius(26),
            Background = new SolidColorBrush(Color.FromArgb(26, 255, 255, 255)),
            BorderBrush = new SolidColorBrush(Color.FromArgb(46, 255, 255, 255)),
            BorderThickness = new Thickness(1),
            UseSystemFocusVisuals = false,
            IsTabStop = false
        };
        fit.Set(_micBtn, b => b.MinHeight = fit.Of(52, 44));
        AutomationProperties.SetName(_micBtn, Loc.T("Onb_VoiceStartBtn"));
        _micBtn.Click += (_, _) => ToggleMic();

        _typeBox = new TextBox
        {
            PlaceholderText = Loc.T("Onb_VoiceTypePlaceholder"),
            FontSize = 14,
            VerticalAlignment = VerticalAlignment.Center,
            UseSystemFocusVisuals = false
        };
        _typeBox.KeyDown += (_, e) => { if (e.Key == Windows.System.VirtualKey.Enter) SubmitTypedTask(); };
        var sendTypedBtn = OnboardingWindow.MakeActionPill(Loc.T("Account_Send"), SubmitTypedTask);
        _typeRow = new Grid { ColumnSpacing = 8, Visibility = Visibility.Collapsed };
        _typeRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        _typeRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        _typeRow.Children.Add(_typeBox);
        Grid.SetColumn(sendTypedBtn, 1);
        _typeRow.Children.Add(sendTypedBtn);

        _statusTitle = new TextBlock
        {
            Text = Loc.T("Onb_VoiceReadyTitle"),
            FontSize = 15,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = new SolidColorBrush(Colors.White),
            TextWrapping = TextWrapping.Wrap
        };
        _statusDetail = new TextBlock
        {
            Text = Loc.T("Onb_VoiceReadyDetail"),
            FontSize = 12,
            Foreground = new SolidColorBrush(OnboardingWindow.Secondary),
            TextWrapping = TextWrapping.Wrap
        };

        var rightCardBody = fit.Set(new StackPanel(), s => s.Spacing = fit.Of(14, 9));
        rightCardBody.Children.Add(topRow);
        rightCardBody.Children.Add(_micBtn);
        rightCardBody.Children.Add(_typeRow);
        rightCardBody.Children.Add(_meter);
        rightCardBody.Children.Add(_statusTitle);
        rightCardBody.Children.Add(_statusDetail);
        rightCardBody.Children.Add(_fallbackActions);

        var rightCard = fit.Set(new Border
        {
            CornerRadius = new CornerRadius(18),
            Background = new SolidColorBrush(Color.FromArgb(18, 255, 255, 255)),
            BorderBrush = new SolidColorBrush(Color.FromArgb(26, 255, 255, 255)),
            BorderThickness = new Thickness(1),
            Child = rightCardBody
        }, c => (c.Padding, c.VerticalAlignment) = (new Thickness(fit.Of(24, 16)), fit.Middle));
        Grid.SetColumn(rightCard, 1);
        mid.Children.Add(rightCard);

        var skipLink = OnboardingWindow.MakeSecondaryLink(Loc.T("Onb_VoiceSkip"), _onSkip);
        skipLink.HorizontalAlignment = HorizontalAlignment.Left;
        _nextBtn = OnboardingWindow.MakePrimaryButton(fit, Loc.T("Onb_Next"), wide: false, _onContinue);

        Element = OnboardingWindow.MakeFramedPage(
            fit, OnboardingWindow.MakeHeader(fit, Loc.T("Onb_VoiceTitle"), Loc.Format("Onb_VoiceSubtitle", voiceKeyLabel)),
            mid, OnboardingWindow.MakeFooter(skipLink, _nextBtn), rowSpacing: 18, bottom: 32);
        _ = CheckMicModeAsync();
        _ = FollowEventsAsync(_sseCts.Token);
    }

    private Border MakePromptCard(OnboardingFit fit, string prompt, string subtitle)
    {
        var row = new Grid { ColumnSpacing = 10 };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var text = new StackPanel { Spacing = 2 };
        text.Children.Add(new TextBlock { Text = $"“{prompt}”", FontSize = 14, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, Foreground = new SolidColorBrush(Colors.White), TextWrapping = TextWrapping.Wrap });
        text.Children.Add(new TextBlock { Text = subtitle, FontSize = 11, Foreground = new SolidColorBrush(OnboardingWindow.Secondary), TextWrapping = TextWrapping.Wrap });
        row.Children.Add(text);

        var runBtn = OnboardingWindow.MakeActionPill(Loc.T("Onb_VoiceTryText"), () => _ = RunPromptAsync(prompt, own: false), accent: false);
        Grid.SetColumn(runBtn, 1);
        row.Children.Add(runBtn);

        return fit.Set(new Border
        {
            CornerRadius = new CornerRadius(14),
            Background = new SolidColorBrush(OnboardingWindow.SurfaceFill(28)),
            Child = row
        }, c => c.Padding = new Thickness(14, fit.Of(10, 6), 12, fit.Of(10, 6)));
    }

    public void Dispose()
    {
        _disposed = true;
        _idleGuard.Stop();
        _voice.Dispose();
        _sseCts.Cancel();
        _sseCts.Dispose();
    }
}
