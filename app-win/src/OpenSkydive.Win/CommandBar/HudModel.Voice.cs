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

    public void ToggleListening()
    {
        if (IsListening) EndVoice(send: true);
        else StartVoice(continuous: true);
    }

    public void StartVoice(bool continuous)
    {
        if (IsListening) return;
        if (Phase == HudPhase.Failed) { Phase = HudPhase.Idle; Activity = ""; }
        SpeechOutput.Shared.Stop();
        voiceContinuous = continuous;
        voiceChecksIntent = continuous;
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
        voice.Start(
            serviceUrl,
            voiceContinuous,
            onPartial: partial => { Text = Vocabulary.Correct(partial, AppPrefs.Shared.Vocabulary); pointMarks.HeardSoFar(Text); Notify(); },
            onUtterance: utt =>
            {
                var heard = Vocabulary.Correct(utt, AppPrefs.Shared.Vocabulary).Trim();
                if (heard.Length == 0) return;
                quickEmptyTakes = 0;
                pointer = PointerContext.Capture() ?? pointer;
                DeliverVoice(heard, pointMarks.Finish());
            },
            onLevel: PushLevel,
            onEnd: TakeEnded);
        ListeningStatus = string.IsNullOrEmpty(voice.ActiveEngineLabel) ? ListeningStatus : voice.ActiveEngineLabel;
        Notify();
    }

    void TakeEnded(string? final, string? error)
    {
        var heard = Vocabulary.Correct(final ?? "", AppPrefs.Shared.Vocabulary).Trim();
        var age = (DateTime.UtcNow - takeStarted).TotalSeconds;
        quickEmptyTakes = heard.Length == 0 && age < 1.5 ? quickEmptyTakes + 1 : 0;
        var point = pointMarks.Finish();
        if (heard.Length > 0) DeliverVoice(heard, point);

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

    void DeliverVoice(string heard, Dictionary<string, object?>? point = null)
    {
        var checkIntent = voiceChecksIntent;
        var rewrite = AppPrefs.Shared.VoiceRewrite;
        var vocabulary = Vocabulary.Terms(AppPrefs.Shared.Vocabulary);
        if (!checkIntent)
        {
            if (!rewrite) { Submit(heard, point); return; }
            ListeningStatus = Loc.Format("Voice_Rewriting", heard);
            Notify();
            var prev = deliveryChain;
            deliveryChain = Task.Run(async () =>
            {
                await prev;
                var verdict = await client.IntentAsync(heard, rewrite: true, vocabulary: vocabulary, timeoutSeconds: 3);
                dispatcher.TryEnqueue(() => Submit(verdict?.Text ?? heard, point));
            });
            return;
        }

        ListeningStatus = Loc.Format("Voice_Checking", heard);
        Notify();
        var prevChain = deliveryChain;
        deliveryChain = Task.Run(async () =>
        {
            await prevChain;
            var verdict = await client.IntentAsync(heard, rewrite: rewrite, vocabulary: vocabulary);
            dispatcher.TryEnqueue(() =>
            {
                if (verdict is { Instruction: false })
                {
                    ListeningStatus = Loc.Format("Voice_NotForMe", heard);
                    Notify();
                    return;
                }
                var sent = verdict?.Text ?? heard;
                ListeningStatus = Loc.Format("Voice_Sent", sent);
                Notify();
                Submit(sent, point);
            });
        });
    }

    void VoiceFailed(string message)
    {
        if (Phase != HudPhase.Running) Phase = HudPhase.Failed;
        Activity = message;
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
