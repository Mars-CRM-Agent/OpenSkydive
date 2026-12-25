using System.Diagnostics;
using System.Net.Http;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace OpenSkydive.Win.Shell;

public enum UpdateStage { UpToDate, Available, Downloading, Verifying, Ready, Installing, Failed }

/// <summary>
/// Automatic update check, background download, SHA-256 verification, staging and silent restart.
/// Reads GitHub's releases/latest (or OPENSKYDIVE_UPDATE_FEED for local/scripted checks) 10 s after launch,
/// every 6 h, and on user action. When AutoDownloadUpdates is on (default), a newer installer is downloaded
/// and verified in the background; clicking "Update &amp; Restart" stops the service cleanly and launches Setup
/// with /VERYSILENT /RELAUNCH, and a normal quit applies a staged installer silently without relaunching.
/// </summary>
public sealed partial class UpdateCheck : IDisposable
{
    private const string DefaultFeed = "https://api.github.com/repos/Mars-CRM-Agent/OpenSkydive/releases/latest";
    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromMinutes(10) };
    private readonly CancellationTokenSource _cts = new();
    private Timer? _timer;
    private string? _notifiedVersion;
    private bool _appliedOnRestart;
    private bool _checking;

    public UpdateStage Stage { get; private set; } = UpdateStage.UpToDate;
    public UpdateRelease? Release { get; private set; }
    public double Progress { get; private set; }
    public string? StagedPath { get; private set; }
    public string? ErrorMessage { get; private set; }
    public bool IsChecking => _checking;

    /// <summary>Backward-compatible summary of the newer release found by the last check, if any.</summary>
    public (string Version, Uri Page)? Available => Release is { } r ? (r.Version, r.Page) : null;

    /// <summary>Called before launching the installer so ShellApp stops the service cleanly and exits.</summary>
    public Action? OnPrepareQuit { get; set; }
    public Action? OnRequestExit { get; set; }
    public event Action? StateChanged;
    public event Action? NotificationRequested;

    public UpdateCheck()
    {
        _http.DefaultRequestHeaders.UserAgent.ParseAdd($"OpenSkydive-Windows/{Current}");
        _http.DefaultRequestHeaders.Accept.ParseAdd("application/vnd.github+json");
    }

    public static string Current
    {
        get
        {
            var asm = Assembly.GetEntryAssembly() ?? typeof(UpdateCheck).Assembly;
            var info = asm.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion;
            if (!string.IsNullOrEmpty(info)) return info.Split('+')[0];
            return asm.GetName().Version?.ToString(3) ?? "0";
        }
    }

    public static bool IsCustomFeed => !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("OPENSKYDIVE_UPDATE_FEED"));

    private static Uri Feed
    {
        get
        {
            var custom = Environment.GetEnvironmentVariable("OPENSKYDIVE_UPDATE_FEED");
            return !string.IsNullOrWhiteSpace(custom) && Uri.TryCreate(custom, UriKind.Absolute, out var u) ? u : new Uri(DefaultFeed);
        }
    }

    /// <summary>resultPath (launch option --update-result): check at once and write the outcome there.</summary>
    public void Start(string? resultPath = null)
    {
        if (resultPath != null)
        {
            _ = Task.Run(async () =>
            {
                var answered = await CheckAsync(allowAutoDownload: false);
                var out_ = new JsonObject
                {
                    ["answered"] = answered,
                    ["available"] = Available?.Version,
                    ["current"] = Current,
                    ["menu"] = MenuTitle,
                    ["page"] = Available?.Page.ToString(),
                };
                try { File.WriteAllText(resultPath, out_.ToJsonString()); } catch { }
            });
            return;
        }
        _timer = new Timer(_ => _ = CheckAsync(), null, TimeSpan.FromSeconds(10), TimeSpan.FromHours(6));
    }

    /// <summary>Reads the feed; true when it answered. A failure keeps the last result.</summary>
    public async Task<bool> CheckAsync(bool allowAutoDownload = true)
    {
        if (_checking || IsBusy) return false;
        _checking = true;
        StateChanged?.Invoke();
        try
        {
            var feed = Feed;
            string json;
            if (feed.IsFile)
                json = await File.ReadAllTextAsync(feed.LocalPath, _cts.Token);
            else
            {
                using var cts = CancellationTokenSource.CreateLinkedTokenSource(_cts.Token);
                cts.CancelAfter(TimeSpan.FromSeconds(20));
                json = await _http.GetStringAsync(feed, cts.Token);
            }

            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;
            var tag = root.GetProperty("tag_name").GetString() ?? "";
            var url = root.GetProperty("html_url").GetString() ?? "";
            if (!Uri.TryCreate(url, UriKind.Absolute, out var page)) return false;
            _checkedAt = DateTime.UtcNow;

            var version = tag.StartsWith('v') ? tag[1..] : tag;
            if (!IsNewer(version, Current))
            {
                Release = null;
                StagedPath = null;
                ErrorMessage = null;
                Stage = UpdateStage.UpToDate;
                return true;
            }

            var release = await UpdateFeed.ResolveAsync(root, tag, version, page, _http, IsCustomFeed, _cts.Token);
            if (Stage == UpdateStage.Ready && Release == release && !string.IsNullOrEmpty(StagedPath) && File.Exists(StagedPath))
                return true;

            Release = release;
            ErrorMessage = null;
            Stage = UpdateStage.Available;
            StateChanged?.Invoke();

            if (allowAutoDownload && UpdateInProgress.ShouldDeferAutoUpdate(release.Version))
                return true;

            if (allowAutoDownload && release.CanSelfUpdate && AppPrefs.Shared.AutoDownloadUpdates)
                _ = DownloadAsync(release);
            else if (allowAutoDownload)
                NotifyOnce(release);
            return true;
        }
        catch
        {
            return false;
        }
        finally
        {
            _checking = false;
            StateChanged?.Invoke();
        }
    }

    public void OnAutoDownloadToggled(bool enabled)
    {
        if (enabled && Stage == UpdateStage.Available && Release is { CanSelfUpdate: true } rel)
            _ = DownloadAsync(rel);
    }

    public async Task DownloadAsync(UpdateRelease release)
    {
        if (IsBusy) return;
        if (!release.CanSelfUpdate) { Open(release.Page); return; }

        Release = release;
        ErrorMessage = null;
        Progress = 0;
        Stage = UpdateStage.Downloading;
        StateChanged?.Invoke();

        try
        {
            var staged = await UpdateInstaller.DownloadAndVerifyAsync(
                release, _http, IsCustomFeed,
                onProgress: p => { Progress = p; StateChanged?.Invoke(); },
                onVerifying: () => { Stage = UpdateStage.Verifying; StateChanged?.Invoke(); },
                ct: _cts.Token);

            StagedPath = staged;
            Progress = 1;
            Stage = UpdateStage.Ready;
            StateChanged?.Invoke();
            NotifyOnce(release);
        }
        catch (OperationCanceledException) { }
        catch (UpdateException ex)
        {
            Stage = UpdateStage.Failed;
            ErrorMessage = LocalizeError(ex.Kind);
            StateChanged?.Invoke();
        }
        catch
        {
            Stage = UpdateStage.Failed;
            ErrorMessage = Loc.T("Update_InstallFailed");
            StateChanged?.Invoke();
        }
    }

    public static bool IsNewer(string candidate, string current)
    {
        static int[] Parts(string s) => s.Split('.').Select(p =>
            int.TryParse(new string(p.TakeWhile(char.IsDigit).ToArray()), out var n) ? n : 0).ToArray();
        var a = Parts(candidate);
        var b = Parts(current);
        for (var i = 0; i < Math.Max(a.Length, b.Length); i++)
        {
            var x = i < a.Length ? a[i] : 0;
            var y = i < b.Length ? b[i] : 0;
            if (x != y) return x > y;
        }
        return false;
    }

    public string MenuTitle => Stage switch
    {
        UpdateStage.Ready when Release is { } r => Loc.Format("Menu_UpdateAndRestart", r.Version),
        UpdateStage.Downloading when Release is { } r => Loc.Format("Menu_UpdateDownloading", r.Version, (int)Math.Round(Progress * 100)),
        UpdateStage.Verifying when Release is { } r => Loc.Format("Menu_UpdateVerifying", r.Version),
        UpdateStage.Installing when Release is { } r => Loc.Format("Menu_UpdateInstalling", r.Version),
        UpdateStage.Available when Release is { } r => Loc.Format("Menu_UpdateAvailable", r.Version),
        UpdateStage.Failed when Release is { } r => Loc.Format("Menu_UpdateAvailable", r.Version),
        _ => Loc.T("Menu_CheckForUpdates")
    };

    public async Task MenuActionAsync()
    {
        switch (Stage)
        {
            case UpdateStage.Ready:
                InstallAndRestart();
                return;
            case UpdateStage.Available or UpdateStage.Failed when Release is { } r:
                NotificationRequested?.Invoke();
                await DownloadAsync(r);
                return;
            case UpdateStage.Downloading:
            case UpdateStage.Verifying:
            case UpdateStage.Installing:
                NotificationRequested?.Invoke();
                return;
        }

        var answered = await CheckAsync();
        if (Release != null) { NotificationRequested?.Invoke(); return; }
        var title = answered ? Loc.T("Update_UpToDate") : Loc.T("Update_Failed");
        var body = answered ? Loc.Format("Update_UpToDateDetail", Current) : Loc.T("Update_FailedDetail");
        _ = Task.Run(() => MessageBox(0, body, title, MbOk | MbIconInformation | MbSetForeground));
    }

    public void PreviewBanner()
    {
        Release = new UpdateRelease("0.2.0", "v0.2.0", new Uri(DefaultFeed), "OpenSkydive-Setup-0.2.0.exe", null, null);
        Stage = UpdateStage.Ready;
        StateChanged?.Invoke();
        NotificationRequested?.Invoke();
    }

    private bool IsBusy => Stage is UpdateStage.Downloading or UpdateStage.Verifying or UpdateStage.Installing;

    private void NotifyOnce(UpdateRelease release)
    {
        if (_notifiedVersion == release.Version) return;
        _notifiedVersion = release.Version;
        NotificationRequested?.Invoke();
    }

    private static string LocalizeError(UpdateFailureKind kind) => kind switch
    {
        UpdateFailureKind.Download => Loc.T("Update_DownloadFailed"),
        UpdateFailureKind.Checksum => Loc.T("Update_ChecksumFailed"),
        UpdateFailureKind.Blocked => Loc.T("Update_Blocked"),
        _ => Loc.T("Update_InstallFailed")
    };

    private static void Open(Uri page)
    {
        try { Process.Start(new ProcessStartInfo(page.ToString()) { UseShellExecute = true }); } catch { }
    }

    public void Dispose()
    {
        _cts.Cancel();
        _timer?.Dispose();
        _http.Dispose();
        _cts.Dispose();
    }

    private const uint MbOk = 0x0, MbIconInformation = 0x40, MbSetForeground = 0x10000;
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int MessageBox(nint hwnd, string text, string caption, uint type);
}
