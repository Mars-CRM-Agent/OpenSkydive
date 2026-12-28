namespace OpenSkydive.CommandBar;

/// <summary>
/// "退出" / "不用了" / "stop" / "never mind" said to the command bar (founder 2026-12-24: saying 退出 did nothing). The
/// service answers it from a word list, never a model (src/agent/exitcmd.js), as <c>exit</c> on POST /agent/intent.
/// It ends everything the bar's voice started: the take and voice mode (the microphone), the task (and with it the
/// planner's live session on the service), spoken feedback, takes still waiting for their check, and the bar itself.
/// "Quit OpenSkydive" quits the app.
/// </summary>
public sealed partial class HudModel
{
    /// <summary>Bumped by an exit: a take checked before it is never sent after it (UI thread only).</summary>
    int exitGeneration;

    /// <summary>Collapses the bar after a spoken exit (HudWindow).</summary>
    public Action? ExitVoiceRequested { get; set; }

    /// <summary>Quits OpenSkydive (ShellApp.Quit), for "quit OpenSkydive".</summary>
    public static Action? QuitApp { get; set; }

    /// <summary>Ends voice, the bar's task and its speech, and collapses the bar (<paramref name="quitApp"/>: quits instead).</summary>
    public void ExitVoice(bool quitApp)
    {
        exitGeneration++;
        SpeechOutput.Shared.Stop();
        voiceContinuous = false;
        if (IsListening) EndVoice(send: false);
        voice.Stop(); // a push-to-talk take that already ended its own listening
        RefuseConsent("stopped"); // one that opened while this take was being checked
        StopRun();
        Text = "";
        ListeningStatus = "";
        DismissOutput();
        Notify();
        if (quitApp) QuitApp?.Invoke(); else ExitVoiceRequested?.Invoke();
    }

    /// <summary>Acts on an exit verdict (UI thread); false when the take was not an exit and was checked before no exit.</summary>
    bool HandledExit(int generation, IntentVerdict? verdict)
    {
        if (generation != exitGeneration) return true; // an exit came first: this take is dropped
        if (verdict?.Exit is not string exit) return false;
        ExitVoice(exit == "app");
        return true;
    }

    /// <summary>Asks the service's word list about a text the bar shows (milliseconds, no model): one judged an exit is
    /// sent after a short quiet instead of the full pause (UtteranceJoiner.ExitDue).</summary>
    void ProbeExit(string shown)
    {
        if (shown.Length is 0 or > 24 || shown == UtterancePause.Speaking) return; // exit phrases are short
        _ = Task.Run(async () =>
        {
            var verdict = await client.IntentAsync(shown, timeoutSeconds: 1, probe: true);
            voice.ExitJudged(shown, verdict?.Exit is not null);
        });
    }

    /// <summary>While an earlier take is still being checked (a slow intent model), a new take is checked for an exit on
    /// its own at once, so "退出" never waits behind it.</summary>
    void ExitFirst(string heard)
    {
        if (deliveryChain.IsCompleted) return;
        var generation = exitGeneration;
        _ = Task.Run(async () =>
        {
            var verdict = await client.IntentAsync(heard, timeoutSeconds: 1, commandsOnly: true);
            if (verdict?.Exit is null) return;
            dispatcher.TryEnqueue(() => HandledExit(generation, verdict));
        });
    }
}
