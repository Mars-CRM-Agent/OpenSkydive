using OpenSkydive.Win.Shell;
namespace OpenSkydive.CommandBar;

/// <summary>
/// Spoken feedback in the command bar (founder 2026-12-22), as HUDModel+Speech.swift on macOS: only a live-video planner
/// speaks, with its own voice (Gemini Live, Mars-Live, Doubao Seed-Realtime; <see cref="SpeechOutput"/> plays it). In
/// screenshot mode the bar is silent. Talking over the voice interrupts it (<see cref="SpeechOutput.BargeIn"/>); the
/// speaker button, Settings &gt; Voice or "别说话了" turn it off, and "打开语音反馈" on again.
/// </summary>
public sealed partial class HudModel
{
    /// <summary>Raised when voice feedback is switched, so the bar's speaker button redraws.</summary>
    public event Action? VoiceFeedbackChanged;

    public bool VoiceFeedbackOn => AppPrefs.Shared.SpeakReplies;

    /// <summary>A <c>voice</c> event of the run in this bar: play its audio, note its words, or drop an interrupted generation.</summary>
    void OnVoice(AgentEvent.Voice v)
    {
        if (v.Flush is { } why) { SpeechOutput.Shared.Flush(v.Key, why); return; }
        if (!AppPrefs.Shared.SpeakReplies || Consent is not null || !OwnsVoice(v.RunId)) return; // a payment question is not talked over
        if (v.Error is { } error) // silent, never a system voice: the bar says why (src/agent/tts.js)
        {
            ListeningStatus = Loc.T(error is "signed_out" or "unauthorized" or "plan_required" or "credits_exhausted" ? "Voice_NeedsPlan" : "Voice_Unavailable");
            Notify();
            return;
        }
        if (v.Words is { } words) SpeechOutput.Shared.Words(words, v.Key);
        if (v.Audio is { } audio) SpeechOutput.Shared.Play(audio, v.Rate, v.Key);
    }

    /// <summary>A push-to-talk take: "别说话了" switches spoken feedback and "退出" ends voice instead of reaching the task (a pattern on the
    /// service, no model, so the take is not held up).</summary>
    void DeliverPushToTalk(string heard, Func<Task>? settled = null, Dictionary<string, object?>? point = null)
    {
        var generation = exitGeneration;
        var prev = deliveryChain;
        deliveryChain = Task.Run(async () =>
        {
            await prev;
            if (settled is not null) await settled(); // the take's early action has its final text (EarlyVoice)
            var verdict = await client.IntentAsync(heard, timeoutSeconds: 1, commandsOnly: true);
            dispatcher.TryEnqueue(() =>
            {
                if (HandledExit(generation, verdict)) return; // "退出" (HudModel.Exit.cs)
                if (verdict?.Feedback is bool on) SetVoiceFeedback(on);
                else if (verdict is { Instruction: false, By: "echo" }) { ListeningStatus = Loc.Format("Voice_NotForMe", heard); Notify(); }
                else Submit(verdict?.Text ?? heard, point, spoken: true); // the service cut the computer's own words out of the take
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
        VoiceFeedbackChanged?.Invoke();
        Notify();
    }
}
