using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>How a take ends: the silence timer, finishing, stopping and the end callback (<see cref="VoiceInput"/>).</summary>
public sealed partial class VoiceInput
{
    /// <summary>
    /// Whether this take watches for sound without words (issue #136): only when an installed local model can take
    /// over (or the model list is not read yet: HandleNoWords decides then), or when the no-words hint is on
    /// (<see cref="NoWordsHint"/>). Otherwise the take behaves as before #136.
    /// </summary>
    static bool WatchesNoWords() => NoWordsHint.On || LocalVoiceModels.Shared.List is null || InstalledModel() is not null;

    void StartSilenceTimer()
    {
        silenceTimer = dispatcher.CreateTimer();
        silenceTimer.Interval = TimeSpan.FromMilliseconds(200);
        silenceTimer.Tick += (timer, _) =>
        {
            if (timer != silenceTimer || finishing) return;
            var now = DateTime.UtcNow;
            var pcm = Interlocked.Read(ref lastPcm);
            if (pcm != 0 && (now - new DateTime(pcm, DateTimeKind.Utc)).TotalSeconds > 3)
                End(Loc.T("Voice_MicStopped"));
            else if (onNoWords is { } noWords && silentWatch.Due(now, out var elapsed))
                noWords(elapsed);
            else if (string.IsNullOrEmpty(latest) && (now - lastActivity).TotalSeconds > 45)
                FinishNow();
            else if (!streamingUtterances && !string.IsNullOrEmpty(latest) && (now - lastChange).TotalSeconds > 1.6)
                FinishNow();
            else if (streamingUtterances && !string.IsNullOrEmpty(latest) && joiner.ExitDue(now, latest, out var exitQuiet))
            { CrashLog.Write($"voice: {exitQuiet:0.00} s quiet after exit words alone, sending the take", null); latest = ""; sendJoined(joiner.Take()); }
            else if (streamingUtterances && joiner.Due(now, out var quiet))
            { CrashLog.Write($"voice: pause of {quiet:0.00} s, sending the joined take", null); latest = ""; sendJoined(joiner.Take()); }
        };
        silenceTimer.Start();
    }

    public void FinishNow()
    {
        if (finalTimer is not null) return;
        finishing = true;
        silenceTimer?.Stop();
        mic.Stop();
        doubaoAsr?.Finish();
        liveAudio?.Finish();
        localAsr?.Finish();
        if (winAsr is not null) _ = winAsr.FinishAsync();
        sapiAsr?.Finish();
        finalTimer = dispatcher.CreateTimer();
        finalTimer.Interval = TimeSpan.FromSeconds(4); finalTimer.IsRepeating = false;
        finalTimer.Tick += (timer, _) => { if (timer == finalTimer) End(null); };
        finalTimer.Start();
    }

    public void Stop() { userCanceled = true; onEnd = null; End(null); }

    /// <summary>The service's word list on a shown text (HudModel.Exit): exit words alone are sent after a short quiet.</summary>
    public void ExitJudged(string shown, bool exit) => dispatcher.TryEnqueue(() => { if (streamingUtterances) joiner.ExitJudged(shown, exit); });

    void End(string? error)
    {
        Interlocked.Increment(ref generation); // Invalidate pending device opens and queued callbacks before cleanup.
        Interlocked.Exchange(ref lastPcm, 0);
        var wasFinishing = finishing;
        var wasCanceled = userCanceled;
        finishing = false;
        userCanceled = false;
        silenceTimer?.Stop(); silenceTimer = null;
        finalTimer?.Stop(); finalTimer = null;
        mic.Stop();
        doubaoAsr?.Dispose(); doubaoAsr = null;
        liveAudio?.Dispose(); liveAudio = null;
        localAsr?.Dispose(); localAsr = null;
        ReleaseRecognizers();
        // With the hint switched off (NoWordsHint), such a take ends as before issue #136.
        var hadSilentSpeech = NoWordsHint.On && error is null && !wasCanceled && wasFinishing && !streamingUtterances && silentWatch.HadSpeech(DateTime.UtcNow) && string.IsNullOrEmpty(latest);
        silentWatch.Reset(enabled: false);
        onNoWords = null;
        var cb = onEnd; onEnd = null;
        if (cb is not null && hadSilentSpeech)
        {
            CrashLog.Write("voice: Windows speech ended with no words after speech-level audio", null);
            Trouble = SpeechTrouble.NoWords;
            error = SpeechTroubles.Guide(SpeechTrouble.NoWords, SpeechLanguages.Name(activeLang), null);
        }
        cb?.Invoke(error is null ? (streamingUtterances ? joiner.Take() : latest) : null, error);
    }

    public void Dispose() => Stop();
}
