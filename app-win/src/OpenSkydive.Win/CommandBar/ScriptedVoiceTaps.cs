using System.Globalization;
using Microsoft.UI.Dispatching;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// OPENSKYDIVE_VOICE_TAPS="3" or "14,20" (scripted end-to-end checks only, like OPENSKYDIVE_TEST_SILENT_WIN_ASR):
/// seconds after <c>--show voice-mode</c> starts voice mode at which the bar acts as on a tap of the voice key, so a
/// check can end a take while it listens or start a second one after the first ended. The voice key monitor ignores
/// injected key events (LLKHF_INJECTED), so a synthetic key press never reaches it. Off when the variable is not set
/// (macOS ScriptedVoiceTaps).
/// </summary>
static class ScriptedVoiceTaps
{
    // Started timers stay referenced until they fire, so the collector never drops one early.
    static readonly List<DispatcherQueueTimer> timers = [];

    public static void Schedule(DispatcherQueue queue, Action tap)
    {
        var raw = Environment.GetEnvironmentVariable("OPENSKYDIVE_VOICE_TAPS");
        if (string.IsNullOrWhiteSpace(raw)) return;
        foreach (var part in raw.Split(','))
        {
            if (!double.TryParse(part.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var seconds)) continue;
            var timer = queue.CreateTimer();
            timer.Interval = TimeSpan.FromSeconds(seconds);
            timer.IsRepeating = false;
            timer.Tick += (_, _) =>
            {
                CrashLog.Write($"voice: scripted voice-key tap at {seconds:0.0} s", null);
                tap();
            };
            timers.Add(timer);
            timer.Start();
        }
    }
}
