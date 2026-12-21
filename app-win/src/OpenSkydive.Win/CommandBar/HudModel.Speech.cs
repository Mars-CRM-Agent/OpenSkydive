using OpenSkydive.Win.Shell;
namespace OpenSkydive.CommandBar;

/// <summary>
/// Spoken feedback in the command bar (founder 2026-12-21), as HUDModel+Speech.swift on macOS: a task the user started
/// or corrected by voice is answered by voice (an acknowledgement, a line when it moves to another app or stays quiet,
/// the result with what it cost); a typed task speaks only its result. Talking over the voice interrupts it
/// (<see cref="SpeechOutput.BargeIn"/>); the speaker button, Settings &gt; Voice or "别说话了" turn it off, and
/// "打开语音反馈" on again. The words come from the service (src/agent/narrate.js).
/// </summary>
public sealed partial class HudModel
{
    /// <summary>The run in progress was started or last corrected by voice: its progress is spoken too.</summary>
    bool speechByVoice;

    /// <summary>Raised when voice feedback is switched, so the bar's speaker button redraws.</summary>
    public event Action? VoiceFeedbackChanged;

    public bool VoiceFeedbackOn => AppPrefs.Shared.SpeakReplies;

    void NoteTurn(bool voice)
    {
        if (voice) speechByVoice = true;
        else if (Mode != HudMode.Steer) speechByVoice = false;
    }

    void OnSpeak(AgentEvent.Speak sp)
    {
        if (!AppPrefs.Shared.SpeakReplies || !speechByVoice || Phase != HudPhase.Running || !IsMine(sp.RunId)) return;
        var kind = sp.Kind switch { "start" => SpeechOutput.Kind.Start, "steer" => SpeechOutput.Kind.Steer, _ => SpeechOutput.Kind.Progress };
        SpeechOutput.Shared.Say(sp.Said, kind, AppPrefs.Shared.SpeechLanguage, AppPrefs.Shared.Language);
    }

    /// <summary>The run ended here: its result is spoken unless corrections typed meanwhile start the next run at once.</summary>
    void SpeakResult(AgentEvent.Final fin, bool steersPending)
    {
        if (!AppPrefs.Shared.SpeakReplies || steersPending) return;
        SpeechOutput.Shared.Say(fin.Spoken ?? Activity, SpeechOutput.Kind.Result, AppPrefs.Shared.SpeechLanguage, AppPrefs.Shared.Language);
    }

    /// <summary>A push-to-talk take: "别说话了" switches spoken feedback instead of reaching the task (a pattern on the
    /// service, no model, so the take is not held up).</summary>
    void DeliverPushToTalk(string heard, Func<Task>? settled = null, Dictionary<string, object?>? point = null)
    {
        var prev = deliveryChain;
        deliveryChain = Task.Run(async () =>
        {
            await prev;
            if (settled is not null) await settled(); // the take's early action has its final text (EarlyVoice)
            var verdict = await client.IntentAsync(heard, timeoutSeconds: 1, commandsOnly: true);
            dispatcher.TryEnqueue(() =>
            {
                if (verdict?.Feedback is bool on) SetVoiceFeedback(on);
                else Submit(heard, point);
            });
        });
    }

    /// <summary>The command bar's speaker button.</summary>
    public void ToggleVoiceFeedback() => SetVoiceFeedback(!AppPrefs.Shared.SpeakReplies);

    public void SetVoiceFeedback(bool on)
    {
        AppPrefs.Shared.SpeakReplies = on;
        AppPrefs.Shared.Save();
        if (!on) SpeechOutput.Shared.Stop("voice feedback off");
        ListeningStatus = Loc.T(on ? "Voice_FeedbackOn" : "Voice_FeedbackOff");
        if (on) SpeechOutput.Shared.Say(ListeningStatus, SpeechOutput.Kind.Result, AppPrefs.Shared.SpeechLanguage, AppPrefs.Shared.Language);
        VoiceFeedbackChanged?.Invoke();
        Notify();
    }
}
