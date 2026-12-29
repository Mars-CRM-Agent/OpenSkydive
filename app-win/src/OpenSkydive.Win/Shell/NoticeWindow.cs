using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using OpenSkydive.Win.Onboarding;
using Windows.Foundation;
using Windows.UI.ViewManagement;
using WinRT.Interop;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// One-time notices from OpenSkydive (docs/account.md "Notices"), as the macOS AccountNotice.swift: the service pulls
/// them with the account, this window shows the first one once in the interface language and marks it seen, and
/// "Chat with support" opens the support window. Looked for 20 s after launch, then every 5 minutes.
/// The window grows with its text, up to the work area; past that the message scrolls and the buttons stay in view.
/// </summary>
public sealed class NoticeWindow : Window
{
    static NoticeWindow? _open;
    static DispatcherQueueTimer? _timer;

    public static void StartPolling(DispatcherQueue dispatcher, Action openSupport)
    {
        _timer = dispatcher.CreateTimer();
        _timer.Interval = TimeSpan.FromSeconds(20);
        _timer.Tick += (t, _) => { t.Interval = TimeSpan.FromMinutes(5); _ = CheckOnce(openSupport); };
        _timer.Start();
    }

    public static async Task CheckOnce(Action openSupport)
    {
        if (_open != null) return;
        AccountStatus s;
        try { s = await AccountClient.Status(); } catch { return; }
        if (!s.SignedIn || s.Notices.Count == 0 || _open != null) return;
        _open = new NoticeWindow(s.Notices[0], openSupport);
        _open.Closed += (_, _) => _open = null;
        _open.Activate();
    }

    const int MinWidth = 420, MinHeight = 230;
    /// <summary>What the window's own frame takes from the content, at most, in DIPs.</summary>
    const double Frame = 4;
    static readonly UISettings UiSettings = new();

    readonly AccountNotice notice;
    readonly StackPanel message = new() { Spacing = 12, Margin = new Thickness(0, 0, 24, 0), VerticalAlignment = VerticalAlignment.Top };
    readonly WrapRow buttons = new() { Spacing = 8, Margin = new Thickness(0, 0, 24, 0), HorizontalAlignment = HorizontalAlignment.Right };
    readonly Grid page = new() { Padding = new Thickness(24, 48, 0, 24), RowSpacing = 12, VerticalAlignment = VerticalAlignment.Top };
    (int Width, int Height) design;
    bool marked;

    NoticeWindow(AccountNotice notice, Action openSupport)
    {
        this.notice = notice;
        var head = new Grid { ColumnSpacing = 10, ColumnDefinitions = { new() { Width = GridLength.Auto }, new() } };
        var iconPath = Path.Combine(AppContext.BaseDirectory, "Assets", "OpenSkydive.png");
        if (File.Exists(iconPath)) head.Children.Add(new Image { Source = new BitmapImage(new Uri(iconPath)), Width = 36, Height = 36 });
        var title = new TextBlock { Text = notice.Title, FontSize = 18, FontWeight = Microsoft.UI.Text.FontWeights.Bold, TextWrapping = TextWrapping.Wrap, VerticalAlignment = VerticalAlignment.Center, Foreground = new SolidColorBrush(WindowChrome.TextPrimary) };
        Grid.SetColumn(title, 1);
        head.Children.Add(title);
        message.Children.Add(head);
        message.Children.Add(new TextBlock { Text = notice.Body, FontSize = 13, TextWrapping = TextWrapping.Wrap, Foreground = new SolidColorBrush(WindowChrome.TextPrimary) });
        if (notice.Action == "support_chat")
        {
            var later = WindowChrome.MakeMacButton(Loc.T("Notice_Later"), Close);
            (later.MinHeight, later.Height) = (later.Height, double.NaN); // as tall as its text once that is enlarged
            buttons.Children.Add(later);
            var chat = new Button { Content = Loc.T("Notice_Support"), Style = (Style)Application.Current.Resources["AccentButtonStyle"] };
            chat.Click += (_, _) => { Close(); openSupport(); };
            buttons.Children.Add(chat);
        }
        else
        {
            var ok = new Button { Content = Loc.T("Notice_OK"), Style = (Style)Application.Current.Resources["AccentButtonStyle"] };
            ok.Click += (_, _) => Close();
            buttons.Children.Add(ok);
        }
        page.RowDefinitions.Add(new RowDefinition());
        page.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        page.Children.Add(new ScrollViewer
        {
            Content = message,
            IsTabStop = false,
            HorizontalScrollMode = ScrollMode.Disabled,
            HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled,
            VerticalScrollBarVisibility = ScrollBarVisibility.Auto
        });
        Grid.SetRow(buttons, 1);
        page.Children.Add(buttons);

        design = (Width, MinHeight);
        WindowChrome.Configure(this, Loc.T("Notice_Title"), design.Width, design.Height, resizable: false);
        Content = new Grid { RequestedTheme = ElementTheme.Dark, Background = new SolidColorBrush(WindowChrome.BgWindow), Children = { page } };
        // Measured while still hidden, so that it opens about right: only a button's own padding comes with the first layout.
        page.Measure(new Size(Width - Frame, double.PositiveInfinity));
        if (Resized(message.DesiredSize.Height, buttons.DesiredSize.Height)) WindowFit.Place(WindowNative.GetWindowHandle(this), AppWindow, design.Width, design.Height);

        var refit = WindowFit.Follow(this, () => design);
        void Grown() { if (Resized(message.ActualHeight, buttons.ActualHeight)) refit(); }
        message.SizeChanged += (_, _) => Grown();
        buttons.SizeChanged += (_, _) => Grown();
        void TextSizeChanged(UISettings s, object e) => DispatcherQueue.TryEnqueue(Grown); // raised on a background thread
        UiSettings.TextScaleFactorChanged += TextSizeChanged;
        Closed += (_, _) => UiSettings.TextScaleFactorChanged -= TextSizeChanged;
        // Any way out marks it seen, so it never shows twice.
        Closed += (_, _) => { if (!marked) { marked = true; _ = AccountClient.NoticeSeen(this.notice.Id).ContinueWith(_ => { }); } };
    }

    /// <summary>As wide as the text size asks for, so lines keep their length, and as tall as the content then is.</summary>
    static int Width => (int)Math.Ceiling(MinWidth * UiSettings.TextScaleFactor);

    /// <summary>Takes the size the content now needs; false when it is the one the window has.</summary>
    bool Resized(double messageHeight, double buttonsHeight)
    {
        var height = page.Padding.Top + messageHeight + page.RowSpacing + buttonsHeight + page.Padding.Bottom + Frame;
        var now = (Width, Math.Max(MinHeight, (int)Math.Ceiling(height)));
        if (now == design) return false;
        design = now;
        return true;
    }
}
