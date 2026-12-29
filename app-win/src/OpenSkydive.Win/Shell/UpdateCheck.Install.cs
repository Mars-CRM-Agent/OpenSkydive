namespace OpenSkydive.Win.Shell;

/// <summary>Installing a staged update: "Update &amp; Restart" and install-on-quit.</summary>
public sealed partial class UpdateCheck
{
    /// <summary>A staged installer whose feed check is older than this is checked again before it is installed.</summary>
    private static readonly TimeSpan RecheckBeforeInstall = TimeSpan.FromMinutes(15);
    private DateTime _checkedAt = DateTime.MinValue;
    private bool _preparingInstall;

    public void InstallAndRestart() => _ = InstallAndRestartAsync();

    /// <summary>
    /// An "Update Ready" banner can stay up for hours while newer releases ship (the feed is read every 6 h). When
    /// the last check is older than RecheckBeforeInstall, the feed is read again first, and a newer release is
    /// downloaded and installed in place of the staged one: a click never installs a version that is already
    /// outdated, which would only bring the banner back for the newer one. A failed check installs the staged one.
    /// </summary>
    public async Task InstallAndRestartAsync()
    {
        if (_preparingInstall || Stage != UpdateStage.Ready || Release is not { } staged) return;
        _preparingInstall = true;
        try
        {
            if (DateTime.UtcNow - _checkedAt > RecheckBeforeInstall)
            {
                await CheckAsync(allowAutoDownload: false);
                if (Release is not { } latest) return;
                if (latest != staged)
                {
                    NotificationRequested?.Invoke();
                    if (!latest.CanSelfUpdate) return;
                    await DownloadAsync(latest);
                    if (Stage != UpdateStage.Ready || Release != latest) return;
                }
            }
            InstallStaged();
        }
        finally
        {
            _preparingInstall = false;
        }
    }

    private void InstallStaged()
    {
        if (Stage != UpdateStage.Ready || Release is not { Sha256: { } sha } rel || string.IsNullOrEmpty(StagedPath))
            return;
        Stage = UpdateStage.Installing;
        StateChanged?.Invoke();
        try
        {
            OnPrepareQuit?.Invoke();
            var setup = UpdateInstaller.LaunchInstaller(StagedPath, sha, relaunch: true);
            UpdateInProgress.Mark(setup, rel.Version);
            _appliedOnRestart = true;
            OnRequestExit?.Invoke();
        }
        catch (UpdateException ex)
        {
            Stage = UpdateStage.Failed; ErrorMessage = LocalizeError(ex.Kind);
            StateChanged?.Invoke(); NotificationRequested?.Invoke();
        }
        catch
        {
            Stage = UpdateStage.Failed; ErrorMessage = Loc.T("Update_InstallFailed");
            StateChanged?.Invoke(); NotificationRequested?.Invoke();
        }
    }

    /// <summary>Called on normal quit: applies a staged installer silently so the next launch opens the new version.</summary>
    public void ApplyOnQuit()
    {
        if (_appliedOnRestart || !AppPrefs.Shared.AutoDownloadUpdates) return;
        if (Stage != UpdateStage.Ready || Release is not { Sha256: { } sha } rel || string.IsNullOrEmpty(StagedPath)) return;
        if (UpdateInProgress.ShouldDeferAutoUpdate(rel.Version)) return;
        try { UpdateInProgress.Mark(UpdateInstaller.LaunchInstaller(StagedPath, sha, relaunch: false), rel.Version); } catch { }
    }
}
