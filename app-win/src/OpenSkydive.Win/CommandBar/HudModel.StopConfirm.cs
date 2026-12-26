using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// A Stop is shown at once and sent until the service confirms the run ended (PR #228: a Stop on macOS took the run off
/// the bar while the service went on with it). POST /agent/stop answers once the run has ended (src/agent/stopwait.js);
/// a failed request or a run still going is sent again. When no attempt confirms it, the run comes back to the bar as
/// running, so a stop that did not take is never shown as one. Every way to stop the bar's run goes through StopRun.
/// </summary>
public sealed partial class HudModel
{
    const int Attempts = 4;

    /// <summary>Sends Stop for <paramref name="id"/> until the service confirms; restores the bar if it never does.</summary>
    void ConfirmStop(string? id, string line, string? agent)
    {
        _ = Task.Run(async () =>
        {
            var last = "";
            for (var attempt = 0; attempt < Attempts; attempt++)
            {
                if (attempt > 0) await Task.Delay(300 * attempt);
                var reply = await client.StopAsync(id);
                if (reply is null) { if (attempt > 0) CrashLog.Write($"stop of {id ?? "the active run"} confirmed on attempt {attempt + 1}", null); return; }
                last = reply;
                CrashLog.Write($"stop of {id ?? "the active run"} not confirmed (attempt {attempt + 1}): {last}", null);
            }
            dispatcher.TryEnqueue(() => RestoreUnstopped(id, line, agent));
        });
    }

    /// <summary>The run did not stop: it is the bar's running run again, unless the bar has started another one since.</summary>
    void RestoreUnstopped(string? id, string line, string? agent)
    {
        CrashLog.Write($"run {id ?? "?"} did not stop; showing it as running again", null);
        if (id is null || Phase == HudPhase.Running) return;
        endedRuns.Remove(id);
        runId = id;
        activeAgentId = agent;
        Phase = HudPhase.Running;
        Activity = line;
        Note(line);
        Notify();
        RunStarted?.Invoke();
    }
}
