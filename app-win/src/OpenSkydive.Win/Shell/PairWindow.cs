using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.CommandBar;
using Windows.System;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// The pairing window (docs/clients/pairing.md), as macOS PairWindow.swift: another app on this PC asks to use
/// OpenSkydive. The request comes from a local program OpenSkydive cannot verify, so Deny is the default button (Enter)
/// and the user is asked to compare the 6-digit code with the one the other app shows. Closing denies; an expired
/// request closes the window.
/// </summary>
public sealed class PairWindow : Window
{
    static PairWindow? _open;

    public static void Install(Microsoft.UI.Dispatching.DispatcherQueue dispatcher)
    {
        PairedBar.Pair += r => Present(r, decide: true);
        PairedBar.PairClosed += id => { if (_open?.request.Id == id) _open.CloseQuietly(); };
        _ = dispatcher;
    }

    public static void Present(PairedBar.PairRequest request, bool decide)
    {
        _open?.CloseQuietly();
        _open = new PairWindow(request, decide);
        _open.Closed += (_, _) => _open = null;
        _open.Activate();
    }

    readonly PairedBar.PairRequest request;
    readonly bool decide;
    bool answered;

    PairWindow(PairedBar.PairRequest request, bool decide)
    {
        this.request = request;
        this.decide = decide;
        WindowChrome.Configure(this, Loc.T("Pair_WindowTitle"), 400, 440, resizable: false);
        var fg = new SolidColorBrush(WindowChrome.TextPrimary);
        var muted = new SolidColorBrush(WindowChrome.TextSecondary);
        var stack = new StackPanel { Spacing = 14, Padding = new Thickness(24, 44, 24, 24) };
        stack.Children.Add(LinkPlusIcon());
        stack.Children.Add(new TextBlock { Text = Loc.Format("Pair_Title", request.ClientName), FontSize = 18, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, TextWrapping = TextWrapping.Wrap, TextAlignment = TextAlignment.Center, Foreground = fg });
        var codeBox = new StackPanel { Spacing = 4 };
        codeBox.Children.Add(new TextBlock { Text = Loc.T("Pair_CodeLabel"), FontSize = 13, HorizontalAlignment = HorizontalAlignment.Center, Foreground = muted });
        var code = request.Code.Length == 6 ? $"{request.Code[..3]} {request.Code[3..]}" : request.Code;
        codeBox.Children.Add(new TextBlock { Text = code, FontSize = 32, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, HorizontalAlignment = HorizontalAlignment.Center, IsTextSelectionEnabled = true, Foreground = fg });
        stack.Children.Add(new Border { CornerRadius = new CornerRadius(12), Padding = new Thickness(0, 12, 0, 12), Background = new SolidColorBrush(Windows.UI.Color.FromArgb(16, 255, 255, 255)), Child = codeBox });
        stack.Children.Add(new TextBlock { Text = Loc.Format("Pair_Check", request.ClientName), FontSize = 13, TextWrapping = TextWrapping.Wrap, TextAlignment = TextAlignment.Center, Foreground = muted });
        stack.Children.Add(new TextBlock { Text = Loc.Format("Pair_Scope", request.ClientName), FontSize = 11, TextWrapping = TextWrapping.Wrap, TextAlignment = TextAlignment.Center, Foreground = muted });
        // MCP tool calls act at once: the per-step approval does not cover them (docs/clients/pairing.md).
        if (request.Scopes?.Contains("mcp") == true)
            stack.Children.Add(new TextBlock { Text = "\u26A0 " + Loc.T("Pair_McpNote"), FontSize = 11, TextWrapping = TextWrapping.Wrap, TextAlignment = TextAlignment.Center, Foreground = new SolidColorBrush(WindowChrome.StatusAmber) });
        var buttons = new Grid { ColumnSpacing = 10 };
        buttons.ColumnDefinitions.Add(new ColumnDefinition());
        buttons.ColumnDefinitions.Add(new ColumnDefinition());
        var allow = new Button { Content = Loc.T("Pair_Allow"), HorizontalAlignment = HorizontalAlignment.Stretch, Height = 34, CornerRadius = new CornerRadius(7) };
        allow.Click += (_, _) => Answer(true);
        // The default button in macOS's accent blue, as on the Mac (PairWindow.swift: .keyboardShortcut(.defaultAction)).
        var deny = new Button { Content = Loc.T("Pair_Deny"), HorizontalAlignment = HorizontalAlignment.Stretch, Height = 34, CornerRadius = new CornerRadius(7),
            Style = (Style)Application.Current.Resources["AccentButtonStyle"], Background = new SolidColorBrush(MacBlue), Foreground = new SolidColorBrush(Microsoft.UI.Colors.White) };
        deny.Click += (_, _) => Answer(false);
        var enter = new KeyboardAccelerator { Key = VirtualKey.Enter };
        enter.Invoked += (_, e) => { e.Handled = true; Answer(false); };
        deny.KeyboardAccelerators.Add(enter);
        Grid.SetColumn(deny, 1);
        buttons.Children.Add(allow);
        buttons.Children.Add(deny);
        stack.Children.Add(buttons);
        Content = new Grid { RequestedTheme = ElementTheme.Dark, Background = new SolidColorBrush(WindowChrome.BgWindow), Children = { stack } };
        deny.Loaded += (_, _) => deny.Focus(FocusState.Programmatic);
        Closed += (_, _) => { if (!answered && decide) { answered = true; _ = PairedBar.Decide(request.Id, false); } };
        if (decide)
        {
            var timer = DispatcherQueue.CreateTimer();
            timer.Interval = TimeSpan.FromSeconds(Math.Max(1, (request.Expires - DateTime.UtcNow).TotalSeconds));
            timer.Tick += (t, _) => { t.Stop(); CloseQuietly(); };
            timer.Start();
        }
    }

    // macOS's system blue in dark appearance (the Mac window's accent colour).
    static readonly Windows.UI.Color MacBlue = WindowChrome.Hex(0x0A84FF);

    /// The Mac's "link.badge.plus": a link with a filled plus badge at its lower right, in the same blue.
    static FrameworkElement LinkPlusIcon()
    {
        var g = new Grid { Width = 44, Height = 40, HorizontalAlignment = HorizontalAlignment.Center };
        // Segoe's link is horizontal; the Mac symbol runs from lower left to upper right, so it is turned by -45°.
        g.Children.Add(new FontIcon { Glyph = "\uE71B", FontSize = 30, Foreground = new SolidColorBrush(MacBlue), HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Top,
            RenderTransformOrigin = new Windows.Foundation.Point(0.5, 0.5), RenderTransform = new RotateTransform { Angle = -45 } });
        var badge = new Border { Width = 18, Height = 18, CornerRadius = new CornerRadius(9), Background = new SolidColorBrush(MacBlue), BorderBrush = new SolidColorBrush(WindowChrome.BgWindow), BorderThickness = new Thickness(2),
            HorizontalAlignment = HorizontalAlignment.Right, VerticalAlignment = VerticalAlignment.Bottom,
            Child = new FontIcon { Glyph = "\uE710", FontSize = 9, Foreground = new SolidColorBrush(Microsoft.UI.Colors.White) } };
        g.Children.Add(badge);
        return g;
    }

    void Answer(bool allow)
    {
        if (answered) return;
        answered = true;
        if (decide) _ = PairedBar.Decide(request.Id, allow);
        Close();
    }

    void CloseQuietly()
    {
        answered = true;
        Close();
    }
}
