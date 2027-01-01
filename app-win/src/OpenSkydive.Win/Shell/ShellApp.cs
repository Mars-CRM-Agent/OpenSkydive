using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;
using OpenSkydive.Win.Onboarding;
using OpenSkydive.Win.Settings;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// Coordinates tray icon, single-instance activation, openskydive:// protocol,
/// service supervision, and shell windows (Onboarding, Settings, What's New, Support).
/// </summary>
public sealed partial class ShellApp : IDisposable
{
    private readonly DispatcherQueue _dispatcher = DispatcherQueue.GetForCurrentThread();
    private SingleInstanceBridge? _instance;
    private TrayIcon? _tray;
    private WhatsNewFeed? _whatsNew;
    private OnboardingWindow? _onboarding;
    private SettingsWindow? _settings;
    private WhatsNewWindow? _whatsNewWindow;
    private SupportWindow? _supportWindow;
    private UpdateBanner? _updateBanner;
    private bool _quitting;
    private readonly UpdateCheck _updates = new();

    private ICommandBarHost? _commandBar;

    public ServiceSupervisor Supervisor { get; } = new();
    public ICommandBarHost CommandBar
    {
        get
        {
            if (_commandBar == null)
            {
                _commandBar = new OpenSkydive.CommandBar.CommandBarHost(
                    Supervisor.BaseUri.ToString().TrimEnd('/'),
                    onOpenSettings: () => _dispatcher.TryEnqueue(() => ShowSettings(SettingsPanes.TakeRequest() ?? SettingsPaneId.General)),
                    onOpenSetup: () => _dispatcher.TryEnqueue(() => ShowOnboarding(page: OnboardingWindow.PageSetup)));
                _commandBar.ApplyScale(AppPrefs.Shared.HudScale);
            }
            return _commandBar;
        }
        set => _commandBar = value;
    }

    public void Launch(string[] args)
    {
        Loc.Initialize(ReadOption(args, "--lang"));

        if (UpdateInProgress.ShouldYield(args, out var installing))
        {
            CrashLog.Note($"update {installing} is installing; Setup relaunches the app");
            Application.Current.Exit();
            return;
        }

        var allowMultiple = args.Contains("--allow-multiple", StringComparer.OrdinalIgnoreCase);
        if (!allowMultiple)
        {
            _instance = new SingleInstanceBridge();
            if (!_instance.IsPrimary)
            {
                _instance.TryForwardToPrimary(args);
                CrashLog.Note("forwarded to the running instance");
                Application.Current.Exit();
                return;
            }
            _instance.StartListening(forwarded => _dispatcher.TryEnqueue(() => HandleActivation(forwarded)));
        }

        var scripted = args.Any(a => a is "--show" or "--run" or "--voice");
        if (!scripted)
        {
            ProtocolRegistrar.EnsureRegistered();
            StartupRegistrar.Apply(AppPrefs.Shared.StartAtLogin);
        }

        _whatsNew = WhatsNewFeed.Load();
        InstallTray();

        Supervisor.StateChanged += () => _dispatcher.TryEnqueue(() => _tray?.UpdateTooltip(Supervisor.Summary));
        // Another program held the service port and the supervisor picked a free one: reopen on the new port.
        Supervisor.PortMoved += () => _dispatcher.TryEnqueue(() =>
        {
            try { ServiceSupervisor.ScheduleRelaunch(); } catch (Exception ex) { CrashLog.Note($"relaunch failed: {ex.Message}"); }
            Quit();
        });
        Supervisor.Start();
        HighRiskConsentCenter.Start(_dispatcher, () => Supervisor.BaseUri);
        MarsVoice.Start(_dispatcher);
        OpenSkydive.CommandBar.CreditsWatch.OpenPlans = () => _dispatcher.TryEnqueue(() => ShowSurface("plans", []));
        if (!scripted) OpenSkydive.CommandBar.CreditsWatch.Start(_dispatcher);
        if (!scripted) NoticeWindow.StartPolling(_dispatcher, ShowSupport);
        if (!scripted && AppPrefs.Shared.VoiceKeyMigrationNoticePending) _dispatcher.TryEnqueue(ShowVoiceKeyNotice);
        _updates.OnPrepareQuit = () =>
        {
            // The single-instance lock stays held until the process exits (Quit), so a launch while the service
            // stops forwards here instead of starting a second instance that offers the same update again.
            if (_commandBar is IDisposable disp) disp.Dispose();
            _commandBar = null;
            Supervisor.StopOwnedService();
        };
        _updates.OnRequestExit = () => _dispatcher.TryEnqueue(Quit);
        _updates.NotificationRequested += () => _dispatcher.TryEnqueue(ShowUpdateBanner);
        _updates.Start(ReadOption(args, "--update-result"));

        // Create the command bar now: it owns the global shortcuts, which must work before the bar is first
        // opened, and onboarding page 3 shows the key it registered.
        _ = CommandBar;
        HandleActivation(args, isStartup: true);
    }

    private void InstallTray()
    {
        _tray = new TrayIcon
        {
            StatusTextProvider = () => Supervisor.Summary,
            HasWhatsNewProvider = () => _whatsNew != null,
            UpdateTitleProvider = () => _updates.MenuTitle,
            SendingLogsProvider = () => TrayDiagnostics.Sending
        };
        _tray.ToggleCommandBarRequested += () => _dispatcher.TryEnqueue(() => CommandBar.Toggle());
        _tray.IconClicked += anchor => _dispatcher.TryEnqueue(() => CommandBar.ToggleFromIcon(anchor));
        _tray.StopRunRequested += () => _dispatcher.TryEnqueue(() => CommandBar.StopRun());
        _tray.RequirementsRequested += () => _dispatcher.TryEnqueue(() => ShowOnboarding(page: OnboardingWindow.PageSetup));
        _tray.WhatsNewRequested += () => _dispatcher.TryEnqueue(ShowWhatsNew);
        _tray.SettingsRequested += () => _dispatcher.TryEnqueue(() => ShowSettings());
        _tray.SupportRequested += () => _dispatcher.TryEnqueue(ShowSupport);
        _tray.CopyDiagnosticIdRequested += () => _dispatcher.TryEnqueue(() => _ = TrayDiagnostics.CopyId());
        _tray.SendDiagnosticLogsRequested += () => _dispatcher.TryEnqueue(() => _ = TrayDiagnostics.SendLogs());
        _tray.UpdatesRequested += () => _dispatcher.TryEnqueue(() => _ = _updates.MenuActionAsync());
        _tray.QuitRequested += () => _dispatcher.TryEnqueue(Quit);
        OpenSkydive.CommandBar.HudModel.QuitApp = () => _dispatcher.TryEnqueue(Quit); // "quit OpenSkydive" said to the bar
    }

    private void HandleActivation(string[] args, bool isStartup = false)
    {
        if (ProtocolRegistrar.FindProtocolUri(args) is { } uri)
        {
            HandleProtocol(uri);
            return;
        }

        // Scripted end-to-end check, as on macOS (AppDelegate --run): type an instruction into the bar and send it.
        if (ReadOption(args, "--run") is { Length: > 0 } instruction)
        {
            CommandBar.Run(instruction);
            RunLater(args);
            return;
        }

        var surface = ReadOption(args, "--show");
        if (!string.IsNullOrEmpty(surface))
        {
            ShowSurface(surface, args);
            RunLater(args);
            return;
        }

        if (isStartup && args.Contains("--voice", StringComparer.OrdinalIgnoreCase))
        {
            StartScriptedVoice();
            return;
        }

        if (!isStartup)
        {
            ShowSettings();
            return;
        }

        if (!AppPrefs.Shared.OnboardingDone)
        {
            ShowOnboarding(page: 0);
            return;
        }
        if (_whatsNew?.HasUnseen == true)
            ShowWhatsNew();
        if (AppPrefs.Shared.VoiceOnLaunch) StartVoiceOnLaunch(); // Settings > Voice (ShellApp.Voice.cs)
    }

    public void HandleProtocol(Uri uri)
    {
        var route = (!string.IsNullOrEmpty(uri.Host) ? uri.Host : uri.AbsolutePath.Trim('/')).ToLowerInvariant();
        if (SettingsLink.TryHandle(route, uri, Supervisor)) return;
        switch (route)
        {
            case "settings":
                // ?pane=agents (and the other pane names) opens that pane: the service sends it when a step is missing there.
                ShowSettings(SettingsPanes.Parse(QueryValue(uri, "pane")));
                break;
            case "permissions":
            case "requirements":
                ShowOnboarding(page: OnboardingWindow.PageSetup);
                break;
            case "onboarding":
                if (_onboarding != null) _onboarding.Activate();
                else ShowOnboarding(page: OnboardingWindow.PageWelcome);
                break;
            case "whats-new":
                ShowWhatsNew();
                break;
            case "support":
                ShowSupport();
                break;
            case "plans":
                PurchaseFunnel.PlansOpened("link"); ShowSurface("plans", []);
                break;
            case "bar":
            case "hud":
                if (!CommandBar.IsVisible) CommandBar.Show(takeFocus: false);
                break;
            case "scale":
                if (ProtocolRegistrar.ParseScaleTarget(uri, AppPrefs.Shared.HudScale) is { } target)
                {
                    AppPrefs.Shared.HudScale = target;
                    AppPrefs.Shared.Save();
                    CommandBar.ApplyScale(target);
                }
                break;
        }
    }

    private void ShowSurface(string surface, string[] args)
    {
        switch (surface.ToLowerInvariant())
        {
            case "onboarding":
                var page = int.TryParse(ReadOption(args, "--onboarding-page"), out var p) ? p : 0;
                ShowOnboarding(page);
                break;
            case "settings":
                var tab = SettingsPanes.Parse(ReadOption(args, "--settings-tab"));
                var query = ReadOption(args, "--settings-search") ?? "";
                ShowSettings(tab, query);
                break;
            case "whatsnew":
            case "whats-new":
                ShowWhatsNew();
                break;
            case "support":
                ShowSupport();
                break;
            case "account":
                ShowSettings(SettingsPanes.Parse("account"), "");
                break;
            case "plans":
                OpenSkydive.Win.Settings.AccountPane.OpenPlansOnLoad = true;
                ShowSettings(SettingsPanes.Parse("account"), "");
                break;
            case "credits":
                CommandBar.Show(takeFocus: false);
                OpenSkydive.CommandBar.CreditsWatch.Preview();
                break;
            case "credits-live":
                OpenSkydive.CommandBar.CreditsWatch.Start(_dispatcher);
                CommandBar.Show(takeFocus: false);
                break;
            case "notice":
                _ = NoticeWindow.CheckOnce(ShowSupport);
                break;
            case "update":
                _updates.PreviewBanner();
                break;
            case "voice-key-notice":
                ShowVoiceKeyNotice();
                break;
            case "permissions":
                ShowSettings(SettingsPaneId.Requirements, "");
                break;
            case "highrisk-consent":
                HighRiskConsentCenter.Preview(_dispatcher, ElementTheme.Dark);
                break;
            case "highrisk-consent-light":
                HighRiskConsentCenter.Preview(_dispatcher, ElementTheme.Light);
                break;
            case "hud":
                CommandBar.Show(takeFocus: false);
                break;
            case "voice":
                CommandBar.ShowVoiceTake();
                break;
            case "voice-mode":
                CommandBar.ShowVoiceTake(continuous: true);
                break;
            default:
                CommandBar.ShowPreview(surface);
                break;
        }
    }

    public void ShowOnboarding(int page = 0)
    {
        if (_onboarding != null)
        {
            _onboarding.GoToPage(page);
            _onboarding.Activate();
            return;
        }
        _onboarding = new OnboardingWindow(
            page,
            onFinish: () =>
            {
                if (!AppPrefs.Shared.OnboardingDone) _whatsNew?.MarkSeen();
                AppPrefs.Shared.OnboardingDone = true;
                AppPrefs.Shared.Save();
                _onboarding?.Close();
                CommandBar.Show(takeFocus: true);
            },
            onOpenAgents: () => ShowSettings(SettingsPaneId.Agents),
            onOpenAccount: () => ShowSettings(SettingsPaneId.Account),
            onOpenModel: () => ShowSettings(SettingsPaneId.Model));
        _onboarding.Closed += (_, _) => _onboarding = null;
        _onboarding.Activate();
    }

    public void ShowSettings(SettingsPaneId pane = SettingsPaneId.General, string query = "")
    {
        if (_settings != null)
        {
            _settings.SelectPane(pane);
            _settings.Activate();
            return;
        }
        // A Settings window that cannot be built is logged and reported, never left to end the app (issue #108).
        try
        {
            _settings = new SettingsWindow(
                Supervisor,
                _updates,
                openOnboarding: () => ShowOnboarding(page: OnboardingWindow.PageSetup),
                openSupport: ShowSupport,
                applyScale: scale => CommandBar.ApplyScale(scale),
                initialPane: pane,
                initialQuery: query);
            _settings.Closed += (_, _) => _settings = null;
            _settings.Activate();
        }
        catch (Exception ex)
        {
            try { _settings?.Close(); } catch { }
            _settings = null;
            SettingsOpenFailure.Report(ex);
        }
    }

    public void ShowWhatsNew()
    {
        if (_whatsNew == null) return;
        _whatsNew.MarkSeen();
        if (_whatsNewWindow != null)
        {
            _whatsNewWindow.Activate();
            return;
        }
        _whatsNewWindow = new WhatsNewWindow(_whatsNew);
        _whatsNewWindow.Closed += (_, _) => _whatsNewWindow = null;
        _whatsNewWindow.Activate();
    }

    public void ShowSupport()
    {
        if (_supportWindow != null)
        {
            _supportWindow.Activate();
            return;
        }
        _supportWindow = new SupportWindow(Supervisor.Port);
        _supportWindow.Closed += (_, _) => _supportWindow = null;
        _supportWindow.Activate();
    }

    private VoiceKeyNoticeBanner? _voiceKeyNotice;
    private bool _voiceKeyNoticeQueued;

    public void ShowVoiceKeyNotice()
    {
        if (!string.Equals(AppPrefs.Shared.VoiceKey, ActiveHotkeys.DefaultVoiceKey, StringComparison.OrdinalIgnoreCase)
            && !Environment.GetCommandLineArgs().Contains("voice-key-notice", StringComparer.OrdinalIgnoreCase))
        {
            return;
        }
        // Queue behind UpdateBanner so the two bottom-right notices never overlap.
        if (_updateBanner != null)
        {
            _voiceKeyNoticeQueued = true;
            return;
        }
        if (_voiceKeyNotice == null)
        {
            _voiceKeyNotice = new VoiceKeyNoticeBanner();
            _voiceKeyNotice.Closed += (_, _) => _voiceKeyNotice = null;
        }
        _voiceKeyNotice.ShowNoActivate();
    }

    public void ShowUpdateBanner()
    {
        // If the migration notice is visible, defer it until the update banner closes so they never stack on the same spot.
        if (_voiceKeyNotice != null)
        {
            _voiceKeyNoticeQueued = AppPrefs.Shared.VoiceKeyMigrationNoticePending;
            _voiceKeyNotice.Close();
            _voiceKeyNotice = null;
        }
        if (_updateBanner == null)
        {
            _updateBanner = new UpdateBanner(_updates);
            _updateBanner.Closed += (_, _) =>
            {
                _updateBanner = null;
                if (_voiceKeyNoticeQueued)
                {
                    _voiceKeyNoticeQueued = false;
                    _dispatcher.TryEnqueue(ShowVoiceKeyNotice);
                }
            };
        }
        _updateBanner.ShowNoActivate();
    }

    public void Quit()
    {
        if (_quitting) return;
        _quitting = true;
        CrashLog.Note(_updates.Stage == UpdateStage.Installing ? "quit for update" : "quit requested"); // src/account/last-run.js reads it
        Dispose();
        _updates.ApplyOnQuit();
        Application.Current.Exit();
    }

    public void Dispose()
    {
        if (_commandBar is IDisposable disp) disp.Dispose();
        _commandBar = null;
        _tray?.Dispose();
        _tray = null;
        _instance?.Dispose();
        _instance = null;
        Supervisor.Dispose();
        _updates.Dispose();
    }

    /// <summary>`--then "20:刚才说什么|50:来不及看"` after --run or --show: more instructions later, delays in seconds.</summary>
    private void RunLater(string[] args)
    {
        foreach (var item in (ReadOption(args, "--then") ?? "").Split('|', StringSplitOptions.RemoveEmptyEntries))
            if (item.Split(':', 2) is [var s, var next] && double.TryParse(s, out var delay))
                _ = Task.Delay(TimeSpan.FromSeconds(delay)).ContinueWith(_ => _dispatcher.TryEnqueue(() => CommandBar.Run(next)));
    }

    /// <summary>The value of <paramref name="key"/> in the link's query, or null.</summary>
    private static string? QueryValue(Uri uri, string key)
    {
        foreach (var part in uri.Query.TrimStart('?').Split('&', StringSplitOptions.RemoveEmptyEntries))
        {
            var kv = part.Split('=', 2);
            if (Uri.UnescapeDataString(kv[0]) == key) return kv.Length > 1 ? Uri.UnescapeDataString(kv[1]) : "";
        }
        return null;
    }

    private static string? ReadOption(string[] args, string name)
    {
        for (var i = 0; i < args.Length - 1; i++)
            if (string.Equals(args[i], name, StringComparison.OrdinalIgnoreCase))
                return args[i + 1];
        return null;
    }
}
