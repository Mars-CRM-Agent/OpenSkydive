using System.Runtime.InteropServices;
using Microsoft.UI;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using OpenSkydive.CommandBar;
using Windows.Graphics;
using Windows.UI;
using WinRT.Interop;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// Non-intrusive floating notification card shown near the bottom-right above the taskbar when an update
/// is ready or available. Uses WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW so it never steals focus.
/// The card fills the whole window and Windows 11 rounds it (DWM corners, a dark DWM border, dark window frame).
/// It used to be a 14 DIP rounded XAML card inside a square window: under a light system theme the light XAML
/// window fill showed in the corners, under the card's translucent rim, and in the light DWM border, as a white
/// ring around the dark card.
/// </summary>
public sealed class UpdateBanner : Window
{
    private const int WidthDip = 352;
    private const int HeightDip = 122;

    private readonly UpdateCheck _updates;
    private readonly TextBlock _title;
    private readonly TextBlock _subtitle;
    private readonly Button _primaryBtn;
    private readonly Button _laterBtn;
    private readonly Border _progressTrack;
    private readonly Border _progressFill;
    private readonly Border _card;
    private readonly Windows.UI.ViewManagement.AccessibilitySettings _access = new();

    public UpdateBanner(UpdateCheck updates)
    {
        _updates = updates;
        Title = Loc.T("Update_ReadyTitle");

        var hwnd = WindowNative.GetWindowHandle(this);
        var windowId = Win32Interop.GetWindowIdFromWindow(hwnd);
        var appWindow = AppWindow.GetFromWindowId(windowId);
        appWindow.IsShownInSwitchers = false;
        if (appWindow.Presenter is OverlappedPresenter p)
        {
            p.IsAlwaysOnTop = true;
            p.IsResizable = false;
            p.IsMinimizable = false;
            p.IsMaximizable = false;
            p.SetBorderAndTitleBar(false, false);
        }

        // Non-activating tool window so showing the banner never interrupts typing in another app.
        const int GwlExStyle = -20;
        const nint WsExToolWindow = 0x00000080;
        const nint WsExNoActivate = 0x08000000;
        var ex = GetWindowLongPtr(hwnd, GwlExStyle);
        SetWindowLongPtr(hwnd, GwlExStyle, ex | WsExToolWindow | WsExNoActivate);
        // No frame left around the card: a borderless OverlappedPresenter keeps WS_THICKFRAME, whose 1-2 px inset
        // showed white inside the DWM border; the window erases black, never in the light system colour.
        var style = HudWin32.GetWindowLong(hwnd, HudWin32.GWL_STYLE);
        HudWin32.SetWindowLong(hwnd, HudWin32.GWL_STYLE, style & ~(HudWin32.WS_CAPTION | HudWin32.WS_THICKFRAME | HudWin32.WS_BORDER));
        HudWin32.ClearFrameFill(hwnd);
        DarkFrame(hwnd);

        // Opaque and edge to edge: DWM clips the corners, so no window fill can show around the card.
        var root = _card = new Border
        {
            RequestedTheme = ElementTheme.Dark,
            Padding = new Thickness(14)
        };

        var grid = new Grid { ColumnSpacing = 12 };
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

        var iconPath = Path.Combine(AppContext.BaseDirectory, "Assets", "OpenSkydive.png");
        if (File.Exists(iconPath))
        {
            var icon = new Image
            {
                Source = new BitmapImage(new Uri(iconPath)),
                Width = 40,
                Height = 40,
                VerticalAlignment = VerticalAlignment.Top
            };
            grid.Children.Add(icon);
        }

        var body = new StackPanel { Spacing = 5 };
        _title = new TextBlock
        {
            FontSize = 13.5,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = new SolidColorBrush(WindowChrome.TextPrimary)
        };
        _subtitle = new TextBlock
        {
            FontSize = 12,
            Foreground = new SolidColorBrush(WindowChrome.TextSecondary),
            TextWrapping = TextWrapping.Wrap
        };
        _progressFill = new Border
        {
            Width = 0,
            Height = 4,
            CornerRadius = new CornerRadius(2),
            HorizontalAlignment = HorizontalAlignment.Left,
            Background = new SolidColorBrush(Color.FromArgb(255, 10, 132, 255))
        };
        _progressTrack = new Border
        {
            Width = 260,
            Height = 4,
            CornerRadius = new CornerRadius(2),
            HorizontalAlignment = HorizontalAlignment.Left,
            Background = new SolidColorBrush(Color.FromArgb(40, 255, 255, 255)),
            Child = _progressFill,
            Visibility = Visibility.Collapsed
        };

        var buttons = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            HorizontalAlignment = HorizontalAlignment.Right,
            Spacing = 8,
            Margin = new Thickness(0, 4, 0, 0)
        };
        _laterBtn = WindowChrome.MakeMacButton(Loc.T("Update_Later"), Hide);
        _primaryBtn = WindowChrome.MakeMacButton(Loc.T("Update_InstallAndRestart"), OnPrimaryClick);
        _primaryBtn.Background = new SolidColorBrush(Color.FromArgb(255, 10, 132, 255));
        _primaryBtn.Foreground = new SolidColorBrush(Colors.White);
        buttons.Children.Add(_laterBtn);
        buttons.Children.Add(_primaryBtn);

        body.Children.Add(_title);
        body.Children.Add(_subtitle);
        body.Children.Add(_progressTrack);
        body.Children.Add(buttons);
        Grid.SetColumn(body, 1);
        grid.Children.Add(body);
        root.Child = grid;
        Content = root;

        _updates.StateChanged += OnStateChanged;
        Closed += (_, _) => _updates.StateChanged -= OnStateChanged;
        ApplyContrast();
        Refresh();
        PositionBottomRight(hwnd, appWindow);
    }

    public void ShowNoActivate()
    {
        ApplyContrast();
        Refresh();
        var hwnd = WindowNative.GetWindowHandle(this);
        var appWindow = AppWindow.GetFromWindowId(Win32Interop.GetWindowIdFromWindow(hwnd));
        PositionBottomRight(hwnd, appWindow);
        ShowWindow(hwnd, 4 /* SW_SHOWNOACTIVATE */);
    }

    public void Hide()
    {
        var hwnd = WindowNative.GetWindowHandle(this);
        ShowWindow(hwnd, 0 /* SW_HIDE */);
    }

    private void OnStateChanged() => DispatcherQueue.TryEnqueue(Refresh);

    /// <summary>Dark frame whatever the system theme, rounded corners on Windows 11, and a dark rim in place of
    /// the light border DWM draws by default (Windows 10 ignores the last two: square corners, no border).</summary>
    private static void DarkFrame(nint hwnd)
    {
        int dark = 1, round = 2 /* DWMWCP_ROUND */;
        uint rim = 0x003C3A3A; // COLORREF 0x00BBGGRR: #3A3A3C
        DwmSetWindowAttribute(hwnd, 20 /* DWMWA_USE_IMMERSIVE_DARK_MODE */, ref dark, sizeof(int));
        DwmSetWindowAttribute(hwnd, 33 /* DWMWA_WINDOW_CORNER_PREFERENCE */, ref round, sizeof(int));
        DwmSetWindowAttribute(hwnd, 34 /* DWMWA_BORDER_COLOR */, ref rim, sizeof(uint));
        HudWin32.SetWindowPos(hwnd, 0, 0, 0, 0, 0, HudWin32.SWP_NOMOVE | HudWin32.SWP_NOSIZE | HudWin32.SWP_NOZORDER
            | HudWin32.SWP_NOACTIVATE | HudWin32.SWP_FRAMECHANGED);
    }

    /// <summary>Read on every show: the dark card, or in a high-contrast theme the theme's window and text colours with a 2 px rim.</summary>
    private void ApplyContrast()
    {
        bool hc;
        try { hc = _access.HighContrast; } catch { hc = false; }
        if (hc && Application.Current.Resources.TryGetValue("SystemColorWindowColor", out var bg) && bg is Color window
            && Application.Current.Resources.TryGetValue("SystemColorWindowTextColor", out var fg) && fg is Color text)
        {
            _card.Background = new SolidColorBrush(window);
            _card.BorderBrush = new SolidColorBrush(text);
            _card.BorderThickness = new Thickness(2);
            _title.Foreground = _subtitle.Foreground = new SolidColorBrush(text);
            return;
        }
        _card.Background = new SolidColorBrush(Color.FromArgb(255, 28, 28, 30));
        _card.BorderBrush = null;
        _card.BorderThickness = new Thickness(0);
        _title.Foreground = new SolidColorBrush(WindowChrome.TextPrimary);
        _subtitle.Foreground = new SolidColorBrush(WindowChrome.TextSecondary);
    }

    private void Refresh()
    {
        var rel = _updates.Release;
        _progressTrack.Visibility = Visibility.Collapsed;
        _primaryBtn.Visibility = Visibility.Visible;
        _primaryBtn.IsEnabled = true;

        switch (_updates.Stage)
        {
            case UpdateStage.Ready when rel != null:
                _title.Text = Loc.T("Update_ReadyTitle");
                _subtitle.Text = Loc.Format("Update_ReadyDetail", rel.Version);
                _primaryBtn.Content = Loc.T("Update_InstallAndRestart");
                break;
            case UpdateStage.Available when rel != null:
                _title.Text = Loc.T("Update_AvailableTitle");
                _subtitle.Text = Loc.Format("Update_AvailableDetail", rel.Version);
                _primaryBtn.Content = Loc.T("Update_Download");
                break;
            case UpdateStage.Downloading when rel != null:
                var pct = (int)Math.Round(_updates.Progress * 100);
                _title.Text = Loc.T("Update_DownloadingTitle");
                _subtitle.Text = Loc.Format("Update_DownloadingDetail", rel.Version, pct);
                _progressFill.Width = Math.Max(4, 260.0 * pct / 100.0);
                _progressTrack.Visibility = Visibility.Visible;
                _primaryBtn.Content = Loc.T("Update_InstallingShort");
                _primaryBtn.IsEnabled = false;
                break;
            case UpdateStage.Verifying when rel != null:
                _title.Text = Loc.T("Update_VerifyingTitle");
                _subtitle.Text = Loc.Format("Update_VerifyingDetail", rel.Version);
                _primaryBtn.Content = Loc.T("Update_InstallingShort");
                _primaryBtn.IsEnabled = false;
                break;
            case UpdateStage.Installing when rel != null:
                _title.Text = Loc.T("Update_InstallingTitle");
                _subtitle.Text = Loc.Format("Update_RestartingDetail", rel.Version);
                _primaryBtn.Content = Loc.T("Update_InstallingShort");
                _primaryBtn.IsEnabled = false;
                break;
            case UpdateStage.Failed:
                _title.Text = Loc.T("Update_FailedTitle");
                _subtitle.Text = _updates.ErrorMessage ?? Loc.T("Update_InstallFailed");
                _primaryBtn.Content = rel != null ? Loc.T("Update_Retry") : Loc.T("Menu_CheckForUpdates");
                break;
            default:
                _title.Text = Loc.T("Update_UpToDate");
                _subtitle.Text = Loc.Format("Update_UpToDateDetail", UpdateCheck.Current);
                _primaryBtn.Visibility = Visibility.Collapsed;
                break;
        }
    }

    private void OnPrimaryClick()
    {
        switch (_updates.Stage)
        {
            case UpdateStage.Ready:
                Hide();
                _updates.InstallAndRestart();
                break;
            case UpdateStage.Available or UpdateStage.Failed when _updates.Release is { } r:
                _ = _updates.DownloadAsync(r);
                break;
            default:
                _ = _updates.CheckAsync();
                break;
        }
    }

    private static void PositionBottomRight(nint hwnd, AppWindow appWindow)
    {
        var dpi = GetDpiForWindow(hwnd);
        var scale = dpi > 0 ? dpi / 96.0 : 1.0;
        var w = (int)Math.Round(WidthDip * scale);
        var h = (int)Math.Round(HeightDip * scale);
        var area = DisplayArea.GetFromWindowId(appWindow.Id, DisplayAreaFallback.Primary).WorkArea;
        var margin = (int)Math.Round(16 * scale);
        appWindow.MoveAndResize(new RectInt32(area.X + area.Width - w - margin, area.Y + area.Height - h - margin, w, h));
    }

    [DllImport("user32.dll")] private static extern bool ShowWindow(nint hwnd, int cmdShow);
    [DllImport("user32.dll")] private static extern uint GetDpiForWindow(nint hwnd);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] private static extern nint GetWindowLongPtr(nint hwnd, int idx);
    [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(nint hwnd, int attr, ref int val, int size);
    [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(nint hwnd, int attr, ref uint val, int size);
    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] private static extern nint SetWindowLongPtr(nint hwnd, int idx, nint val);
}
