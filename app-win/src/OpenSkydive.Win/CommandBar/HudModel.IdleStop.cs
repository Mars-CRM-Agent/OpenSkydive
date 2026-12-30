using Microsoft.UI.Dispatching;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>Stops voice mode the app started by itself once <see cref="VoiceIdleClock"/> runs out, the way Esc ends
/// it: nothing it heard in that time was an accepted command, so nothing is sent.</summary>
public sealed partial class HudModel
{
    /// <summary>The next voice mode is started by the app itself (ShellApp.StartVoiceOnLaunch); read once.</summary>
    public bool StartsUnasked { get; set; }
    bool unasked;
    DispatcherQueueTimer? idleTimer;

    void WatchUnaskedVoice(bool continuous)
    {
        unasked = StartsUnasked && continuous;
        StartsUnasked = false;
        idleTimer?.Stop();
        if (!unasked) return;
        var span = VoiceIdleClock.Limit(Environment.GetEnvironmentVariable("OPENSKYDIVE_LAUNCH_VOICE_IDLE_S"));
        var clock = new VoiceIdleClock(span, DateTime.UtcNow);
        idleTimer = dispatcher.CreateTimer();
        idleTimer.Interval = TimeSpan.FromSeconds(1);
        idleTimer.Tick += (t, _) =>
        {
            if (!IsListening || !unasked) { t.Stop(); return; }
            if (!clock.Tick(DateTime.UtcNow, busy: Phase is HudPhase.Running or HudPhase.Queued)) return;
            t.Stop();
            CrashLog.Write($"voice: voice mode started at launch stopped after {span.TotalSeconds:0} s without a command", null);
            EndVoice(send: false);
        };
        idleTimer.Start();
    }
}
