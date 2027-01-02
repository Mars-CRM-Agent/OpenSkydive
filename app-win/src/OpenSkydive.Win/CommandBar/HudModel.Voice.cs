using OpenSkydive.Win.Shell;
namespace OpenSkydive.CommandBar;

/// <summary>Voice-mode and push-to-talk extensions for <see cref="HudModel"/>.</summary>
public sealed partial class HudModel
{
    bool voiceContinuous;
    bool voiceChecksIntent;
    DateTime takeStarted;
    int quickEmptyTakes;
    Task deliveryChain = Task.CompletedTask;
    EarlyVoice? earlyVoice;
    /// <summary>"Open &lt;app&gt;" at the head of a take starts while the user still speaks (EarlyVoice.cs).</summary>
    EarlyVoice Early => earlyVoice ??= new EarlyVoice(client);

    public void ToggleListening()
    {
        if (IsListening) EndVoice(send: true);
        else StartVoice(continuous: true);
    }

    public void StartVoice(bool continuous)
    {
        if (IsListening) return;
        if (Phase == HudPhase.Failed) { Phase = HudPhase.Idle; Activity = ""; VoiceFix = SpeechTrouble.None; }
        SpeechOutput.Shared.Stop();
        voiceContinuous = continuous;
        voiceChecksIntent = continuous;
        WatchUnaskedVoice(continuous); // HudModel.IdleStop.cs
        quickEmptyTakes = 0;
        IsListening = true;
        ListeningStatus = Loc.T("Voice_Listening");
        Notify();
        Listen();
    }

    public void EndVoice(bool send)
    {
        var wasContinuous = voiceContinuous;
        voiceContinuous = false;
        if (!IsListening) return;
        // Push-to-talk (!wasContinuous) always flushes the recognizer on key-up even before a partial arrives.
        if (send && (!wasContinuous || !string.IsNullOrWhiteSpace(Text)))
        {
            voice.FinishNow();
            return;
        }
        if (!send) Early.Drop();
        voice.Stop();
        IsListening = false;
        pointMarks.End();
        Notify();
    }

    void Listen()
    {
        Text = "";
        pointer = PointerContext.Capture() ?? pointer;
        pointMarks.Begin();
        takeStarted = DateTime.UtcNow;
        speechBegan = null;
        Early.NewTake();
        voice.OnDirectStarted = DirectStarted; // HudModel.Direct.cs
        voice.Start(
            serviceUrl,
            voiceContinuous,
            onPartial: partial =>
            {
                Text = SpeechScript.Normalize(Vocabulary.Correct(partial, AppPrefs.Shared.Vocabulary)); FieldHeard = Text.Length > 0;
                if (partial.Length > 0) speechBegan ??= DateTime.UtcNow;
                if (Consent is not null) return; // an answer to a payment question starts and corrects nothing
                SpeechOutput.Shared.BargeIn(partial); // the user talks over spoken feedback: it stops at once
                if (!voice.Direct) Early.Heard(Text); // the service leaves out its own voice (early.js); a direct take already runs
                pointMarks.HeardSoFar(Text);
                if (voiceContinuous) ProbeExit(partial); // exit words alone are sent after a short quiet (HudModel.Exit)
                Notify();
            },
            onUtterance: utt =>
            {
                var heard = SpeechScript.Normalize(Vocabulary.Correct(utt, AppPrefs.Shared.Vocabulary)).Trim();
                if (heard.Length == 0) return;
                quickEmptyTakes = 0;
                pointer = PointerContext.Capture() ?? pointer;
                var (send, point) = pointMarks.Finish(heard);
                if (send) DeliverVoice(heard, point); else KeepMarkCommand();
            },
            onLevel: level => { sounds.Hear(level, DateTime.UtcNow); PushLevel(level); },
            onEnd: TakeEnded);
        ListeningStatus = string.IsNullOrEmpty(voice.ActiveEngineLabel) ? ListeningStatus : voice.ActiveEngineLabel;
        Notify();
    }

    void TakeEnded(string? final, string? error)
    {
        var heard = SpeechScript.Normalize(Vocabulary.Correct(final ?? "", AppPrefs.Shared.Vocabulary)).Trim();
        var age = (DateTime.UtcNow - takeStarted).TotalSeconds;
        quickEmptyTakes = heard.Length == 0 && age < 1.5 ? quickEmptyTakes + 1 : 0;
        var (send, point) = pointMarks.Finish(heard);
        if (send) DeliverVoice(heard, point); else if (heard.Length > 0) KeepMarkCommand();

        var recoverable = error is null ? quickEmptyTakes < 3 : age > 5;
        if (voiceContinuous && recoverable) { Listen(); return; }

        IsListening = false;
        pointMarks.End();
        voiceContinuous = false;
        Text = "";
        if (error is not null) VoiceFailed(error);
        else if (quickEmptyTakes >= 3) VoiceFailed(Loc.T("Voice_KeepsStopping"));
        Notify();
    }

    /// <summary>A bare "标注一下" or "关闭标注" is the bar's own (PointMarks): it is not sent, and its early action is dropped.</summary>
    void KeepMarkCommand()
    {
        Early.Drop();
        Early.NewTake();
    }

    void DeliverVoice(string heard, Dictionary<string, object?>? point = null)
    {
        if (ConsentHeard(heard)) return;
        speechBegan = null;
        var checkIntent = voiceChecksIntent;
        var rewrite = AppPrefs.Shared.VoiceRewrite;
        var vocabulary = Vocabulary.Terms(AppPrefs.Shared.Vocabulary);
        var spoken = SpeechOutput.Shared.RecentLines;
        var quiet = SpeechOutput.Shared.QuietMs(voice.SoundOnset);
        if (quiet is { } q && spoken.Count > 0) SpeechOutput.Shared.Note($"take quiet {q} ms");
        SpeechOutput.Shared.BargeIn(heard); // engines without partial results interrupt when the words arrive whole
        var settled = Early.Settle(heard);
        var generation = exitGeneration;
        ExitFirst(heard);
        if (!checkIntent)
        {
            if (!rewrite) { DeliverPushToTalk(heard, settled, point); return; }
            ListeningStatus = Loc.Format("Voice_Rewriting", heard);
            Notify();
            var prev = deliveryChain;
            deliveryChain = Task.Run(async () =>
            {
                await prev;
                await settled();
                var verdict = await client.IntentAsync(heard, rewrite: true, vocabulary: vocabulary, timeoutSeconds: 3, spoken: spoken, ptt: true, quietMs: quiet);
                dispatcher.TryEnqueue(() =>
                {
                    if (HandledExit(generation, verdict)) return;
                    if (verdict?.Feedback is bool on) SetVoiceFeedback(on);
                    else if (verdict is { Instruction: false, By: "echo" }) { ListeningStatus = Loc.Format("Voice_NotForMe", heard); Notify(); }
                    else Submit(SpeechScript.Normalize(verdict?.Text ?? heard), point, voice: true);
                });
            });
            return;
        }

        ListeningStatus = Loc.Format("Voice_Checking", heard);
        Notify();
        var prevChain = deliveryChain;
        deliveryChain = Task.Run(async () =>
        {
            await prevChain;
            await settled();
            var verdict = await client.IntentAsync(heard, rewrite: rewrite, vocabulary: vocabulary, spoken: spoken, quietMs: quiet);
            dispatcher.TryEnqueue(() =>
            {
                if (HandledExit(generation, verdict)) return;
                if (verdict?.Feedback is bool on) { SetVoiceFeedback(on); return; }
                if (verdict is { Instruction: false })
                {
                    ListeningStatus = Loc.Format("Voice_NotForMe", heard);
                    Notify();
                    return;
                }
                var sent = SpeechScript.Normalize(verdict?.Text ?? heard);
                ListeningStatus = Loc.Format("Voice_Sent", sent);
                Notify();
                Submit(sent, point, voice: true);
            });
        });
    }

    void VoiceFailed(string message)
    {
        if (Phase != HudPhase.Running) Phase = HudPhase.Failed;
        Activity = message;
        VoiceFix = voice.Trouble;
    }

    /// <summary>The failed take has a setting to change: the output card offers to open it and stays until closed.</summary>
    public SpeechTrouble VoiceFix { get; private set; }

    /// <summary>Opens Settings &gt; Voice (HudWindow).</summary>
    public Action? OpenSettings { get; set; }

    /// <summary>Opens where <see cref="VoiceFix"/> is fixed: Windows privacy or sound settings, or Settings &gt; Voice for X-ASR.</summary>
    public void FixVoice()
    {
        if (VoiceFix is SpeechTrouble.NoRecognizer or SpeechTrouble.NoWords) { VoiceMenuCard.RequestVoicePane(); OpenSettings?.Invoke(); }
        else SpeechTroubles.OpenWindowsSettings(VoiceFix);
    }

    void PushLevel(double level)
    {
        for (var i = 0; i < levels.Length - 1; i++) levels[i] = levels[i + 1];
        levels[^1] = Math.Clamp(level, 0.12, 1.0);
        LevelsChanged?.Invoke();
    }
}

public sealed partial class HudModel
{
    /// <summary>A point shot was kept: the listening line says so for a moment (PointMarks).</summary>
    void PointShot(int n)
    {
        if (!IsListening) return;
        var line = ListeningStatus;
        var saved = Loc.Format("Point_Saved", n);
        ListeningStatus = saved;
        Notify();
        var t = dispatcher.CreateTimer();
        t.Interval = TimeSpan.FromSeconds(1.5);
        t.IsRepeating = false;
        t.Tick += (_, _) => { if (ListeningStatus == saved) { ListeningStatus = line; Notify(); } };
        t.Start();
    }
}
