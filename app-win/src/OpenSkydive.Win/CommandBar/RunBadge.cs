using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Design.Controls;
using OpenSkydive.Design.Motion;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.CommandBar;

/// <summary>A non-activating run control anchored to the command bar. Only the mark moves.</summary>
internal sealed partial class RunBadge : IDisposable
{
    const double BaseWidth = 340;
    internal const double BaseHeight = 126;
    const double Top = 8, MarkSize = 72, CapsuleHeight = 38;
    readonly Grid capsuleHost;
    bool textPending;
    bool prepared, disposed;
    public event Action? Hidden;
    public event Action? Shown;

    // Read the current HWND, including a dodge in progress, at each departure.
    internal (ScreenPoint Tip, uint Dpi)? Departure()
    {
        if (!visible || pointer is null || !SkydiveMotion.Enabled) return null;
        var pos = window.AppWindow.Position;
        var px = frame.Px;
        var inset = MarkSize / 2 - Companion.FlightGlyph.Tip;
        return (new ScreenPoint(pos.X + (BaseWidth / 2 - inset) * px,
            pos.Y + (Top + Companion.FlightGlyph.Tip) * px), (uint)Math.Round(px * 96));
    }

    readonly HudModel model;
    readonly Func<bool> barVisible;
    readonly Func<(int X, int Y, int W, int H)> barFrame;
    readonly Window window;
    readonly HudBackdrop backdrop = new();
    readonly nint hwnd;
    readonly Canvas scaleHost;
    readonly ScaleTransform scaleTransform = new();
    readonly TextBlock activityText;
    double scale = 1.0;
    bool visible;

    public RunBadge(HudModel model, Action openBar, Func<bool> barVisible, Func<(int X, int Y, int W, int H)> barFrame)
    {
        this.model = model;
        this.barVisible = barVisible;
        this.barFrame = barFrame;

        window = new Window { Title = "OpenSkydive Running", SystemBackdrop = backdrop };
        hwnd = WinRT.Interop.WindowNative.GetWindowHandle(window);
        HudWin32.ConfigureFloatingWindow(window, hwnd, noActivate: true);

        var root = new StackPanel
        {
            Width = BaseWidth,
            Spacing = 1,
            Padding = new Thickness(0, Top, 0, 0),
            HorizontalAlignment = HorizontalAlignment.Center,
            RequestedTheme = ElementTheme.Dark,
        };

        var markBtn = ControlPalette.CreateBareButton();
        markBtn.Width = markBtn.MinWidth = MarkSize;
        markBtn.Height = markBtn.MinHeight = MarkSize;
        markBtn.HorizontalAlignment = HorizontalAlignment.Center;
        markBtn.Content = BuildMarkVisual();
        markBtn.Click += (_, _) => openBar();
        AutomationProperties.SetName(markBtn, Loc.T("Badge_OpenBar"));
        ToolTipService.SetToolTip(markBtn, Loc.T("Badge_OpenBar"));

        activityText = new TextBlock
        {
            FontFamily = new FontFamily("Segoe UI Variable Small"),
            FontSize = 14,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = new SolidColorBrush(Colors.White),
            TextTrimming = TextTrimming.CharacterEllipsis,
            MaxLines = 1,
            MinWidth = 72,
            MaxWidth = 248,
            TextAlignment = TextAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
        };

        var stopVisual = new Grid
        {
            Width = 28,
            Height = 28,
            CornerRadius = new CornerRadius(14),
            Background = new SolidColorBrush(Colors.White),
        };
        stopVisual.Children.Add(new Border
        {
            Width = 10,
            Height = 10,
            CornerRadius = new CornerRadius(2.5),
            Background = new SolidColorBrush(Color.FromArgb(217, 0, 0, 0)),
        });

        var stopBtn = ControlPalette.CreateBareButton();
        stopBtn.Width = stopBtn.MinWidth = 34;
        stopBtn.Height = stopBtn.MinHeight = 34;
        stopBtn.VerticalAlignment = VerticalAlignment.Center;
        stopBtn.Content = stopVisual;
        stopBtn.Click += (_, _) => model.Stop();
        AutomationProperties.SetName(stopBtn, Loc.T("Badge_Stop"));
        ToolTipService.SetToolTip(stopBtn, Loc.T("Badge_Stop"));
        BindStopMotion(stopBtn, stopVisual);

        var capsuleRow = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 8,
            Padding = new Thickness(14, 0, 1, 0),
            VerticalAlignment = VerticalAlignment.Center,
        };
        capsuleRow.Children.Add(activityText);
        capsuleRow.Children.Add(stopBtn);

        capsuleHost = new Grid
        {
            Height = CapsuleHeight,
            CornerRadius = new CornerRadius(CapsuleHeight / 2),
            Background = HudGlass.TintBrush(),
            BorderBrush = HudGlass.RimBrush(),
            BorderThickness = new Thickness(1),
            HorizontalAlignment = HorizontalAlignment.Center,
        };
        // Only this pill needs the native blur. A run never needs its own desktop capture.
        HudGlass.Register(capsuleHost, CapsuleHeight / 2);
        capsuleHost.Children.Add(capsuleRow);

        root.Children.Add(markBtn);
        root.Children.Add(capsuleHost);
        root.RenderTransform = scaleTransform;
        root.RenderTransformOrigin = new Windows.Foundation.Point(0, 0);

        scaleHost = new Canvas { Background = new SolidColorBrush(Colors.Transparent) };
        scaleHost.Children.Add(root);
        window.Content = scaleHost;
        capsuleHost.SizeChanged += (_, _) =>
        {
            UpdateBackdropShapes();
            if (visible && lastTarget is { } target) Dodge(target);
        };
        scaleHost.SizeChanged += (_, _) => UpdateBackdropShapes();

        model.StateChanged += OnModelChanged;
        OnModelChanged();
    }

    public void SetScale(double value)
    {
        scale = HudScale.Clamp(value);
        scaleTransform.ScaleX = scaleTransform.ScaleY = scale;
        if (visible) Place();
    }

    // Size the hidden HWND and build reusable composition animations off the submit path.
    public void Prepare()
    {
        if (prepared) return;
        prepared = window.DispatcherQueue.TryEnqueue(Microsoft.UI.Dispatching.DispatcherQueuePriority.Low, () =>
        {
            if (disposed || visible) return;
            activityText.Text = Loc.T("Bar_Planning");
            Place();
            scaleHost.UpdateLayout();
            UpdateBackdropShapes();
            if (SkydiveMotion.Enabled) PrepareMotion();
        });
    }

    /// <summary>Shows the badge while the bar's run goes on and the bar is away; call whenever the bar shows or hides.</summary>
    public void Sync(bool? running = null)
    {
        var shouldShow = (running ?? model.Phase == HudPhase.Running) && !barVisible();
        if (visible == shouldShow) return;
        visible = shouldShow;
        if (!visible)
        {
            slideTimer?.Stop();
            lastTarget = null;
            StopMotion();
            Hidden?.Invoke();
            HudWin32.ShowWindow(hwnd, HudWin32.SW_HIDE);
            return;
        }

        UpdateText();
        Place();
        window.AppWindow.Show(activateWindow: false);
        // Place skips a window that did not move, and the bar raised itself since: back above the folding bar.
        HudWin32.SetWindowPos(hwnd, HudWin32.FloatLayer, 0, 0, 0, 0,
            HudWin32.SWP_NOMOVE | HudWin32.SWP_NOSIZE | HudWin32.SWP_NOACTIVATE | HudWin32.SWP_SHOWWINDOW);
        backdrop.OnShown();
        UpdateBackdropShapes();
        StartMotion();
        Shown?.Invoke();
    }

    void OnModelChanged()
    {
        if (!visible || model.Phase != HudPhase.Running || barVisible()) { Sync(); return; }
        // Collapse a burst of streaming deltas into a single text layout.
        if (textPending) return;
        textPending = window.DispatcherQueue.TryEnqueue(() =>
        {
            textPending = false;
            if (visible) UpdateText();
        });
    }

    void UpdateText()
    {
        var next = string.IsNullOrEmpty(model.Activity) ? Loc.T("Bar_Planning") : model.Activity;
        if (activityText.Text != next) activityText.Text = next;
    }

    /// <summary>The bar was given another place while it is away: the mark and its capsule go there.</summary>
    public void Moved() { if (visible) Place(); }

    void Place()
    {
        var bar = barFrame();
        var dpi = HudWin32.MonitorDpiAt(bar.X + bar.W / 2, bar.Y);
        var (wPx, hPx) = TargetPixelSize(dpi);
        var work = HudPlacement.Work(bar.X + bar.W / 2, bar.Y);
        var (x, y) = BarMove.Clamped(bar.X + (bar.W - wPx) / 2, bar.Y, wPx, hPx, work);
        var px = scale * dpi / 96.0;
        slideTimer?.Stop();
        frame = (x, y, wPx, hPx, px);
        var app = window.AppWindow;
        var pos = app.Position;
        var size = app.Size;
        if (pos.X != x || pos.Y != y || size.Width != wPx || size.Height != hPx)
            HudWin32.SetWindowPos(hwnd, HudWin32.FloatLayer, x, y, wPx, hPx, HudWin32.SWP_NOACTIVATE);
        UpdateBackdropShapes();
    }

    (int W, int H) TargetPixelSize(uint dpi) =>
        ((int)Math.Ceiling(BaseWidth * scale * dpi / 96.0), (int)Math.Ceiling(BaseHeight * scale * dpi / 96.0));

    void UpdateBackdropShapes()
    {
        if (disposed || scaleHost.XamlRoot is not { } root) return;
        if (capsuleHost.ActualWidth <= 0) return;
        if (regionKey == (scale * root.RasterizationScale, capsuleHost.ActualWidth)) return;
        var dpi = Math.Max(96u, HudWin32.GetDpiForWindow(hwnd));
        var (wPx, hPx) = TargetPixelSize(dpi);
        backdrop.SetShapes(HudGlass.Shapes(scaleHost, root.RasterizationScale), new System.Numerics.Vector2(wPx, hPx), root.RasterizationScale);
        ClipInput(scale * root.RasterizationScale);
    }

    public void Dispose()
    {
        disposed = true;
        model.StateChanged -= OnModelChanged;
        Sync(running: false);
        window.Close();
    }
}
