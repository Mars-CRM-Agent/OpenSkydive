// Recovery from a service that stopped (issue #157): Restart service works whenever the app hosts the service or
// nobody serves the port, not only while a child still runs, and the status row says why the last child stopped,
// from the "openskydive: fatal:" line the service writes to stderr before it exits (src/crash-log.js).
namespace OpenSkydive.Win.Shell;

public sealed partial class ServiceSupervisor
{
    private const string FatalPrefix = "openskydive: fatal:";
    private string? _lastFatal;

    /// <summary>
    /// Restart service can act: the app hosts the service, or nobody serves the port (it exited, timed out or is
    /// waiting for its next start). Only a service run by another program (External) is restarted there.
    /// </summary>
    public bool CanRestart => Mode != ServiceMode.External;

    /// <summary>The service is not running (exited, waiting to start again, or never started): logs go without it.</summary>
    public bool IsDown => Mode == ServiceMode.Down;

    /// <summary>Stops the app's service if it runs and starts it now, skipping any back-off delay a crash left.</summary>
    public void RestartOwnedService()
    {
        StopOwnedService();
        _restartDelaySec = 2.0;
        _failures = 0;
        Spawn();
    }

    // Not tied to _child: the exit event clears it before the last stderr lines arrive. Spawn clears _lastFatal.
    private void NoteFatal(string? line)
    {
        if (line == null || !line.StartsWith(FatalPrefix, StringComparison.Ordinal)) return;
        var why = line[FatalPrefix.Length..].Trim();
        if (why.Length > 0) _lastFatal = why.Length > 160 ? why[..160] + "…" : why;
    }

    /// <summary>"exited with status 1 · TypeError: …" when the service said why, else "exited with status 1".</summary>
    private string ExitReason(int code)
    {
        // stderr is read on another thread: give the last lines a moment to arrive after the exit event.
        for (var i = 0; i < 10 && _lastFatal == null && code != 0; i++) Thread.Sleep(20);
        var exited = Loc.Format("Service_Exited", code);
        return _lastFatal is { } why ? $"{exited} · {why}" : exited;
    }
}
