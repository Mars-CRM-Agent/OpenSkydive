using Microsoft.UI;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Windows.UI;
using WinRT.Interop;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// Coordinates the floating high-risk app authorization dialog on Windows (mirrors macOS HighRiskConsentWindow.swift).
/// Only real user clicks in this window can approve a request ("Allow Once" or "Allow Always").
/// </summary>
public static class HighRiskConsentCenter
{
    static CancellationTokenSource? _cts;
    static ConsentClient? _client;
    static HighRiskConsentWindow? _open;

    public static event Action? GrantsChanged;

    public static void Start(DispatcherQueue dispatcher, Func<Uri> baseUri)
    {
        _cts?.Cancel();
        _cts = new CancellationTokenSource();
        _client = new ConsentClient(baseUri);
        var ct = _cts.Token;
        _ = Task.Run(async () =>
        {
            await foreach (var ev in _client.EventsAsync(ct))
            {
                dispatcher.TryEnqueue(() => Handle(ev));
            }
        }, ct);
    }

    public static void Preview(DispatcherQueue dispatcher, ElementTheme theme = ElementTheme.Default)
    {
        dispatcher.TryEnqueue(() =>
        {
            var sample = new HighRiskConsent("preview", null, "openai.codex_2p2nqsd0c76g0!app", "Codex", "sensitive", "", "", 60);
            ShowWindow(sample, theme);
        });
    }

    static void Handle(ConsentEvent ev)
    {
        switch (ev)
        {
            case ConsentEvent.Asked { Consent: var consent }:
                if (_open?.ConsentId == consent.Id) return;
                ShowWindow(consent, ElementTheme.Default);
                break;
            case ConsentEvent.Closed c when _open is not null && (c.Id.Length == 0 || _open.ConsentId == c.Id):
                _open.DismissSilently();
                _open = null;
                break;
        }
    }

    static void ShowWindow(HighRiskConsent consent, ElementTheme theme)
    {
        _open?.DismissSilently();
        HighRiskConsentWindow? win = null;
        win = new HighRiskConsentWindow(consent, theme, (decision, reason) =>
        {
            if (ReferenceEquals(_open, win)) _open = null;
            if (consent.Id == "preview" || _client is null) return;
            var client = _client;
            _ = Task.Run(async () =>
            {
                await client.AnswerAsync(consent.Id, decision, reason);
                if (decision == "always") GrantsChanged?.Invoke();
            });
        });
        _open = win;
        win.Activate();
    }
}

sealed class HighRiskConsentWindow : Window
{
    public string ConsentId { get; }
    readonly Action<string, string?> _onDecide;
    bool _settled;

    public HighRiskConsentWindow(HighRiskConsent consent, ElementTheme theme, Action<string, string?> onDecide)
    {
        ConsentId = consent.Id;
        _onDecide = onDecide;

        var isLight = theme == ElementTheme.Light;
        var bg = isLight ? Color.FromArgb(255, 248, 249, 251) : WindowChrome.BgWindow;
        var inkPrimary = isLight ? Color.FromArgb(255, 24, 24, 28) : WindowChrome.TextPrimary;
        var inkSecondary = isLight ? Color.FromArgb(255, 92, 95, 102) : WindowChrome.TextSecondary;

        var badge = new Border
        {
            Width = 48,
            Height = 48,
            CornerRadius = new CornerRadius(12),
            Background = new SolidColorBrush(Color.FromArgb(42, 245, 158, 11)),
            VerticalAlignment = VerticalAlignment.Top,
            Child = new FontIcon
            {
                Glyph = "\uE730",
                FontSize = 24,
                Foreground = new SolidColorBrush(Color.FromArgb(255, 245, 158, 11)),
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center,
            }
        };

        var copyStack = new StackPanel { Spacing = 6 };
        copyStack.Children.Add(new TextBlock
        {
            Text = Loc.Format("HighRisk_Title", consent.AppName),
            FontSize = 16,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = new SolidColorBrush(inkPrimary),
            TextWrapping = TextWrapping.Wrap,
        });
        copyStack.Children.Add(new TextBlock
        {
            Text = Loc.Format("HighRisk_Body", consent.AppName),
            FontSize = 13,
            Foreground = new SolidColorBrush(inkSecondary),
            TextWrapping = TextWrapping.Wrap,
        });
        if (!string.IsNullOrEmpty(consent.AppId))
        {
            copyStack.Children.Add(new TextBlock
            {
                Text = consent.AppId,
                FontFamily = new FontFamily("Cascadia Mono, Consolas"),
                FontSize = 11,
                Foreground = new SolidColorBrush(inkSecondary),
                Margin = new Thickness(0, 2, 0, 0),
            });
        }

        var header = new Grid { ColumnSpacing = 14 };
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        header.Children.Add(badge);
        Grid.SetColumn(copyStack, 1);
        header.Children.Add(copyStack);

        var btnGrid = new Grid { ColumnSpacing = 10, Margin = new Thickness(0, 14, 0, 0) };
        for (var i = 0; i < 3; i++) btnGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

        var denyBtn = MakeButton(Loc.T("HighRisk_Deny"), "HighRiskDeny", () => Decide("deny", null));
        var onceBtn = MakeButton(Loc.T("HighRisk_AllowOnce"), "HighRiskAllowOnce", () => Decide("once", null));
        var alwaysBtn = MakeButton(Loc.T("HighRisk_AllowAlways"), "HighRiskAllowAlways", () => Decide("always", null));
        StyleBrandOrangeButton(alwaysBtn);

        Grid.SetColumn(denyBtn, 0);
        Grid.SetColumn(onceBtn, 1);
        Grid.SetColumn(alwaysBtn, 2);
        btnGrid.Children.Add(denyBtn);
        btnGrid.Children.Add(onceBtn);
        btnGrid.Children.Add(alwaysBtn);

        var footnote = new TextBlock
        {
            Text = Loc.T("HighRisk_Footnote"),
            FontSize = 11,
            Foreground = new SolidColorBrush(inkSecondary),
            TextWrapping = TextWrapping.Wrap,
            Margin = new Thickness(0, 8, 0, 0),
        };

        var root = new StackPanel
        {
            Padding = new Thickness(22, 30, 22, 16),
            Spacing = 6,
            Children = { header, btnGrid, footnote }
        };

        var shell = new Grid
        {
            RequestedTheme = theme == ElementTheme.Default ? ElementTheme.Default : theme,
            Background = new SolidColorBrush(bg),
            Children = { root }
        };
        shell.PreviewKeyDown += (_, e) =>
        {
            if (e.Key is Windows.System.VirtualKey.Enter or Windows.System.VirtualKey.Space)
            {
                e.Handled = true; // typing Enter or Space must never accidentally approve
            }
            else if (e.Key == Windows.System.VirtualKey.Escape)
            {
                e.Handled = true;
                Decide("deny", "closed");
            }
        };
        Content = shell;

        WindowChrome.Configure(this, Loc.T("HighRisk_WindowTitle"), 460, 268, resizable: false);
        if (AppWindow.Presenter is OverlappedPresenter op) op.IsAlwaysOnTop = true;
        WindowFit.Place(WindowNative.GetWindowHandle(this), AppWindow, 460, 268);
        Closed += (_, _) => { if (!_settled) Decide("deny", "closed"); };
    }

    static Button MakeButton(string text, string automationId, Action onClick)
    {
        var btn = new Button
        {
            Content = text,
            HorizontalAlignment = HorizontalAlignment.Stretch,
            Height = 36,
            IsTabStop = false, // Enter/Space must never accidentally approve a high-risk app
        };
        btn.Click += (_, _) => onClick();
        AutomationProperties.SetAutomationId(btn, automationId);
        AutomationProperties.SetName(btn, text);
        return btn;
    }

    static void StyleBrandOrangeButton(Button btn)
    {
        var normal = new SolidColorBrush(WindowChrome.BrandOrange);
        var hover = new SolidColorBrush(Color.FromArgb(255, 0xEB, 0x6B, 0x22));
        var pressed = new SolidColorBrush(Color.FromArgb(255, 0xD4, 0x5B, 0x18));
        var white = new SolidColorBrush(Colors.White);
        btn.Background = normal;
        btn.Foreground = white;
        btn.BorderBrush = normal;
        btn.BorderThickness = new Thickness(0);
        btn.FontWeight = Microsoft.UI.Text.FontWeights.SemiBold;
        btn.Resources["ButtonBackground"] = normal;
        btn.Resources["ButtonBackgroundPointerOver"] = hover;
        btn.Resources["ButtonBackgroundPressed"] = pressed;
        btn.Resources["ButtonForeground"] = white;
        btn.Resources["ButtonForegroundPointerOver"] = white;
        btn.Resources["ButtonForegroundPressed"] = white;
        btn.Resources["ButtonBorderBrush"] = normal;
        btn.Resources["ButtonBorderBrushPointerOver"] = hover;
        btn.Resources["ButtonBorderBrushPressed"] = pressed;
    }

    void Decide(string decision, string? reason)
    {
        if (_settled) return;
        _settled = true;
        _onDecide(decision, reason);
        try { Close(); } catch { }
    }

    public void DismissSilently()
    {
        _settled = true;
        try { Close(); } catch { }
    }
}
