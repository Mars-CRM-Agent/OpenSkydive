using Microsoft.UI;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Companion;
using OpenSkydive.Win.Settings;
using OpenSkydive.Win.Shell;
using WinRT.Interop;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Borderless, topmost, transparent command bar window: summoned by the Settings shortcut (Ctrl+Alt+Space by
/// default), stopped by Esc / the stop shortcut, voiced by Left Ctrl, scaled
/// 70–160 %, and non-activating unless typing.
/// </summary>
public sealed partial class HudWindow : IDisposable
{
    // Room under the status row for an open menu: the Agent menu with its Live video section (Off and three services)
    // needs about 500 DIPs, as on macOS (HUDController.menuExtra); 340 cut the live rows off.
    const double ExpandedExtra = 540;

    readonly Window window;
    readonly HudBackdrop backdrop = new();
    readonly nint hwnd;
    readonly HudView view;
    readonly Canvas scaleHost;
    readonly ScaleTransform scaleTransform = new();
    readonly PanelFlight flight;
    readonly HotkeyCenter hotkeys;
    readonly VoiceKeyMonitor voiceKey;
    readonly CursorCompanion companion;
    readonly RunBadge runBadge;
    readonly OutputFloat outputFloat;
    readonly TaskBoard board = new();
    nint previousForeground;
    double scale = 1.0;
    bool visible;
    int placedX, placedY, placedW;
    bool hasPlaced;
    bool hasUserDragged;
    bool hasCliScale;
    bool focusPending;

    public HudModel Model { get; }
    public bool IsVisible => visible;

    public HudWindow(string serviceUrl = "http://127.0.0.1:18790", Action? onOpenSettings = null, Action? onOpenSetup = null)
    {
        window = new Window { Title = "OpenSkydive Command Bar", SystemBackdrop = backdrop };
        hwnd = WindowNative.GetWindowHandle(window);
        HudWin32.ConfigureFloatingWindow(window, hwnd, noActivate: false);

        Model = new HudModel(window.DispatcherQueue, serviceUrl);
        companion = new CursorCompanion(window.DispatcherQueue);
        runBadge = new RunBadge(Model, () => Show(takeKey: true), () => visible, BarFramePx);
        outputFloat = new OutputFloat(Model, BarFramePx, () => visible);
        view = new HudView(Model, board, onOpenSettings ?? (() => { }), ResizeForContent, () => visible);
        Model.OpenAccount = () => { VoiceMenuCard.RequestAccountPane(); onOpenSettings?.Invoke(); };
        Model.TurnOnBrowser = id => { BrowserControl.RequestConfirm(id); SettingsPanes.Request(SettingsPaneId.Browsers); onOpenSettings?.Invoke(); };
        Model.OpenSetup = onOpenSetup; Model.OpenSettings = onOpenSettings;
        Model.ExitVoiceRequested = Hide; // "退出" said to the bar (HudModel.Exit.cs)
        CreditsWatch.OpenAccount = Model.OpenAccount;
        WatchDrag();
        view.ScaleRequested += StepScale;
        view.EscapeRequested += HandleEscape;
        view.InputPressed += () => { if (visible) TakeKeyboard(); };
        view.RenderTransform = new TransformGroup { Children = { flightScale, scaleTransform } };
        view.RenderTransformOrigin = new Windows.Foundation.Point(0, 0);

        scaleHost = new Canvas { Background = new SolidColorBrush(Colors.Transparent) };
        scaleHost.Children.Add(view);
        flight = SetUpFlight();
        view.CanAnimateToolbar = () => visible && !flight.IsFlying;
        view.ToolbarTransformChanged = UpdateBackdropShapes;
        window.Content = scaleHost;
        backdrop.UseLiquid(window, hwnd);
        scaleHost.LayoutUpdated += (_, _) => UpdateBackdropShapes();

        var cli = Environment.GetCommandLineArgs();
        for (var i = 0; i < cli.Length - 1; i++)
            if (cli[i].Equals("-hudScale", StringComparison.OrdinalIgnoreCase) && double.TryParse(cli[i + 1], out var s))
            {
                scale = HudScale.Clamp(s);
                scaleTransform.ScaleX = scaleTransform.ScaleY = scale;
                runBadge.SetScale(scale);
                outputFloat.SetScale(scale);
                hasCliScale = true;
            }

        hotkeys = new HotkeyCenter(hwnd);
        hotkeys.RegisterFromPrefs(summon: Toggle, stop: () => Model.Stop());
        view.Refresh(); GuardClose();

        WatchPlace();
        voiceKey = new VoiceKeyMonitor(window.DispatcherQueue);
        WatchVoiceKey();
        WatchEscape();

        Model.StepReceived += (id, agent, pt, line) =>
        {
            companion.Follow(id, agent, pt, line);
            // Any agent's step, the bar's own or another client's: the result card must not cover where it acts.
            if (pt is { } at) outputFloat.Dodge(at);
            if (Model.Phase == HudPhase.Running && !id.StartsWith("mcp:", StringComparison.Ordinal) && !SideTasks.IsSide(id))
            {
                board.Remove(id);
                if (pt is { } p) outputFloat.Follow(p);
            }
            else board.Step(id, agent, line);
        };
        Model.RunStarted += () => { if (!Model.IsListening && Model.Consent is null) { HideForRun(); runBadge.Sync(running: true); } };
        Model.SideEnded += (id, ok, text) => board.End(id, ok, text);
        Model.RunEnded += id => { if (id is not null) companion.Dismiss(id, 1.8); };
        window.Activated += (_, e) => OnActivated(e);
    }

    public void Toggle() { if (visible) { Model.RefuseConsent("closed"); Hide(); } else Show(takeKey: true); }

    public void Show(bool takeKey = true, bool listenOnOpen = true) => Show(takeKey, anchor: null, listenOnOpen: listenOnOpen);

    /// <summary>Shows the bar; from a tray-icon <paramref name="anchor"/> (screen pixels) it flies out of the icon.
    /// <paramref name="listen"/> overrides Settings > Voice's listen-on-open: a tray click follows AppPrefs.IconClickListens.</summary>
    public void Show(bool takeKey, (int X, int Y)? anchor, bool listenOnOpen = true, bool? listen = null)
    {
        if (flight.IsLanding) flight.Cancel();
        var fg = HudWin32.GetForegroundWindow();
        if (fg != 0 && fg != hwnd) previousForeground = fg;

        CreditsWatch.Poke(); CreditsWatch.BarOpened();
        HudWin32.SetNoActivate(hwnd, !takeKey);
        if (!visible && Model.Phase == HudPhase.Running) view.Refresh();
        PositionAndResize();
        var (flightW, flightH) = TargetPixelSize();
        flight.Prepare(anchor, flightW, flightH);
        if (takeKey)
        {
            window.Activate();
            TakeKeyboard();
            // Summoning the bar starts listening when Settings > Voice asks for it (macOS HUDController listenOnOpen).
            if (listenOnOpen && (listen ?? AppPrefs.Shared.ListenOnOpen) && !Model.IsListening) Model.ToggleListening();
        }
        else
        {
            window.AppWindow.Show(activateWindow: false);
        }
        if (window.AppWindow.Presenter is OverlappedPresenter p) p.IsAlwaysOnTop = !HudWin32.SteppedBack;
        HudWin32.SetWindowPos(hwnd, HudWin32.FloatLayer, 0, 0, 0, 0,
            HudWin32.SWP_NOMOVE | HudWin32.SWP_NOSIZE | HudWin32.SWP_NOACTIVATE | HudWin32.SWP_SHOWWINDOW);
        visible = true;
        MarkShown();
        if (anchor is null) UpdateBackdropShapes();
        flight.Launch(placedX, placedY, flightW, flightH);
        runBadge.Sync();
        outputFloat.BarChanged();
        var cli = Environment.GetCommandLineArgs();
        if (cli.Any(a => a.Equals("--agent-menu-open", StringComparison.OrdinalIgnoreCase)))
            view.SetAgentMenuOpen(true);
        if (cli.Any(a => a.Equals("--voice-menu-open", StringComparison.OrdinalIgnoreCase)))
            view.SetVoiceMenuOpen(true);
        window.DispatcherQueue.TryEnqueue(() => { view.Refresh(); ResizeForContent(); });
    }

    public void Hide()
    {
        if (!visible) return;
        if (Model.IsListening) Model.EndVoice(send: false); // a collapsed bar never keeps the microphone open
        visible = false;
        focusPending = false;
        var (w, h) = TargetPixelSize();
        flight.Land(placedX, placedY, w, h, () =>
        {
            HudWin32.ShowWindow(hwnd, HudWin32.SW_HIDE);
            backdrop.OnHidden();
            RestorePreviousForeground();
            runBadge.Sync();
            outputFloat.BarChanged();
            CreditsWatch.BarClosed();
        });
    }

    void HideForRun()
    {
        visible = false;
        focusPending = false;
        HudWin32.ShowWindow(hwnd, HudWin32.SW_HIDE);
        backdrop.OnHidden();
        RestorePreviousForeground();
    }

    public void StepScale(int steps) { hasCliScale = false; SetScale(HudScale.Stepped(scale, steps)); }

    public void SetScale(double value)
    {
        if (hasCliScale) return;
        scale = HudScale.Clamp(value);
        scaleTransform.ScaleX = scaleTransform.ScaleY = scale;
        runBadge.SetScale(scale);
        outputFloat.SetScale(scale);
        if (!visible) return;
        if (!hasUserDragged) PositionAndResize();
        else ResizeForContent();
    }

    public void PreviewCompanions() => companion.Preview();

    public void ApplyPreviewState(string state)
    {
        Model.ApplyPreview(state, board);
        view.Refresh();
        ResizeForContent();
    }

    /// <summary>
    /// Gives the bar the keyboard: drop the no-activate style, win the foreground from whatever app had it, and
    /// focus the text box once the window is active (a Focus call before activation is dropped).
    /// </summary>
    void TakeKeyboard()
    {
        HudWin32.SetNoActivate(hwnd, false);
        focusPending = true;
        HudFocus.TakeForeground(hwnd);
        FocusInputNow();
        window.DispatcherQueue.TryEnqueue(Microsoft.UI.Dispatching.DispatcherQueuePriority.Low, FocusInputNow);
    }

    void FocusInputNow()
    {
        if (!visible && !focusPending) return;
        if (view.FocusInput() && HudWin32.GetForegroundWindow() == hwnd) focusPending = false;
    }

    // The blurred desktop shows only inside the glass shapes.
    void UpdateBackdropShapes()
    {
        if (!visible || scaleHost.XamlRoot is not { } root) return;
        var (wPx, hPx) = TargetPixelSize();
        var surface = hostPixels == default ? new System.Numerics.Vector2(wPx, hPx) : hostPixels;
        backdrop.SetShapes(HudGlass.Shapes(scaleHost, root.RasterizationScale), surface, root.RasterizationScale);
    }

    (int X, int Y, int W, int H) BarFramePx()
    {
        if (hasPlaced) return (placedX, placedY, placedW, TargetPixelSize().H);
        return HudPlacement.ComputePosition(d => PixelSize(d, Model.Expanded));
    }

    void PositionAndResize()
    {
        var (x, y, wPx, hPx) = HudPlacement.ComputePosition(d => PixelSize(d, Model.Expanded));
        placedX = x;
        placedY = y;
        placedW = wPx;
        hasPlaced = true;
        ApplyHostFrame(wPx, hPx, HudWin32.MonitorDpiAt(x + wPx / 2, y));
        UpdateBackdropShapes();
    }

    void ResizeForContent()
    {
        if (!visible) return;
        var (wPx, hPx) = TargetPixelSize();
        if (!hasPlaced) { PositionAndResize(); return; }
        var newX = placedX + (placedW - wPx) / 2;
        placedX = newX;
        if (placedW != wPx) FitBarToScreen(wPx);
        placedW = wPx;
        ApplyHostFrame(wPx, hPx, Math.Max(96u, HudWin32.GetDpiForWindow(hwnd)));
        UpdateBackdropShapes();
    }

    (int W, int H) TargetPixelSize() => PixelSize(Math.Max(96u, HudWin32.GetDpiForWindow(hwnd)), Model.Expanded);

    (int W, int H) PixelSize(uint dpi, bool expanded, bool host = false)
    {
        var dipW = host ? HudView.HostWidth : view.PanelWidth;
        var dipH = (host ? HudView.HostHeight : view.BaseHeight) + (expanded ? ExpandedExtra : 0) + board.HeightForItems()
            + (CreditsWatch.Left is null ? 0 : CreditsWatch.RowHeight);
        return ((int)Math.Ceiling(dipW * scale * dpi / 96.0), (int)Math.Ceiling(dipH * scale * dpi / 96.0));
    }

    void RestorePreviousForeground()
    {
        if (previousForeground != 0 && previousForeground != hwnd)
            HudWin32.SetForegroundWindow(previousForeground);
    }

    public void Dispose()
    {
        if (flight.IsFlying) flight.Cancel();
        view.StopToolbarMotion();
        UnwatchEscape();
        hotkeys.Dispose();
        voiceKey.Dispose();
        runBadge.Dispose();
        outputFloat.Dispose();
        companion.Dispose();
        Model.Dispose();
        disposing = true; window.Close();
    }
}
