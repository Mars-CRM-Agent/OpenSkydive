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
/// One-time non-intrusive floating notice shown once after a legacy user's default voice key
/// migrates from Left Ctrl to Left Alt. Uses WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW so it never
/// steals focus, and offers a one-click button to switch back to Left Ctrl.
/// </summary>
public sealed class VoiceKeyNoticeBanner : Window
{
    const int WidthDip = 368;
    const int HeightDip = 136;
    bool closing;
    readonly Action onPrefsChanged;

    public VoiceKeyNoticeBanner(int extraBottomDip = 0)
    {
        Title = Loc.T("VoiceKeyNotice_Title");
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

        const int GwlExStyle = -20;
        const nint WsExToolWindow = 0x00000080;
        const nint WsExNoActivate = 0x08000000;
        var ex = GetWindowLongPtr(hwnd, GwlExStyle);
        SetWindowLongPtr(hwnd, GwlExStyle, ex | WsExToolWindow | WsExNoActivate);
        var style = HudWin32.GetWindowLong(hwnd, HudWin32.GWL_STYLE);
        HudWin32.SetWindowLong(hwnd, HudWin32.GWL_STYLE, style & ~(HudWin32.WS_CAPTION | HudWin32.WS_THICKFRAME | HudWin32.WS_BORDER));
        HudWin32.ClearFrameFill(hwnd);

        var grid = new Grid { ColumnSpacing = 12 };
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

        var iconPath = Path.Combine(AppContext.BaseDirectory, "Assets", "OpenSkydive.png");
        if (File.Exists(iconPath))
        {
            grid.Children.Add(new Image
            {
                Source = new BitmapImage(new Uri(iconPath)),
                Width = 38,
                Height = 38,
                VerticalAlignment = VerticalAlignment.Top
            });
        }

        var body = new StackPanel { Spacing = 6 };
        body.Children.Add(new TextBlock
        {
            Text = Loc.T("VoiceKeyNotice_Title"),
            FontSize = 13.5,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = new SolidColorBrush(WindowChrome.TextPrimary)
        });
        body.Children.Add(new TextBlock
        {
            Text = Loc.T("VoiceKeyNotice_Body"),
            FontSize = 12,
            Foreground = new SolidColorBrush(WindowChrome.TextSecondary),
            TextWrapping = TextWrapping.Wrap
        });

        var actions = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, Margin = new Thickness(0, 4, 0, 0) };
        var okBtn = WindowChrome.MakeMacButton(Loc.T("VoiceKeyNotice_GotIt"), () => Dismiss(keepLeftCtrl: false));
        okBtn.Background = new SolidColorBrush(Color.FromArgb(255, 10, 132, 255));
        okBtn.Foreground = new SolidColorBrush(Colors.White);
        var revertBtn = WindowChrome.MakeMacButton(Loc.T("VoiceKeyNotice_KeepLeftCtrl"), () => Dismiss(keepLeftCtrl: true));
        actions.Children.Add(okBtn);
        actions.Children.Add(revertBtn);
        body.Children.Add(actions);

        Grid.SetColumn(body, 1);
        grid.Children.Add(body);

        Content = new Border
        {
            RequestedTheme = ElementTheme.Dark,
            Padding = new Thickness(14),
            Background = new SolidColorBrush(Color.FromArgb(255, 34, 34, 38)),
            BorderBrush = new SolidColorBrush(Color.FromArgb(50, 255, 255, 255)),
            BorderThickness = new Thickness(1),
            Child = grid
        };

        var scale = HudWin32.GetDpiForWindow(hwnd) / 96.0;
        var w = (int)Math.Round(WidthDip * scale);
        var h = (int)Math.Round(HeightDip * scale);
        var work = DisplayArea.GetFromWindowId(windowId, DisplayAreaFallback.Primary).WorkArea;
        var margin = (int)Math.Round(16 * scale);
        var extraBottom = (int)Math.Round(extraBottomDip * scale);
        appWindow.MoveAndResize(new RectInt32(work.X + work.Width - w - margin, work.Y + work.Height - h - margin - extraBottom, w, h));

        // Auto-dismiss as soon as the user changes the voice key away from LeftAlt (via Settings or command bar).
        onPrefsChanged = () => DispatcherQueue?.TryEnqueue(() =>
        {
            if (closing) return;
            if (!string.Equals(AppPrefs.Shared.VoiceKey, ActiveHotkeys.DefaultVoiceKey, StringComparison.OrdinalIgnoreCase))
            {
                Dismiss(keepLeftCtrl: false);
            }
        });
        AppPrefs.Shared.Changed += onPrefsChanged;
        Closed += (_, _) => { closing = true; AppPrefs.Shared.Changed -= onPrefsChanged; };
    }

    public void ShowNoActivate()
    {
        var hwnd = WindowNative.GetWindowHandle(this);
        HudWin32.ShowWindow(hwnd, HudWin32.SW_SHOWNOACTIVATE);
    }

    void Dismiss(bool keepLeftCtrl)
    {
        if (closing) return;
        closing = true;
        AppPrefs.Shared.Changed -= onPrefsChanged;
        var prefs = AppPrefs.Shared;
        var dirty = prefs.VoiceKeyMigrationNoticePending || keepLeftCtrl;
        prefs.VoiceKeyMigrationNoticePending = false;
        if (keepLeftCtrl)
        {
            prefs.VoiceKey = ActiveHotkeys.OldDefaultVoiceKey;
            prefs.VoiceKeyUserChosen = true;
        }
        if (dirty) prefs.Save();
        Close();
    }

    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")]
    static extern nint GetWindowLongPtr(nint hWnd, int nIndex);
    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")]
    static extern nint SetWindowLongPtr(nint hWnd, int nIndex, nint dwNewLong);
}
