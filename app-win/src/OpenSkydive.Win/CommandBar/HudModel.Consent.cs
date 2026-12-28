using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>One payment step the service holds until the user answers (the <c>consent</c> event): <paramref name="Text"/>
/// is the sentence shown, the same one that is spoken, in the language of the task. <paramref name="ButtonsOnly"/>: spoken
/// answers are off for it (the service could not judge other words, or asked again too often); the bar says to click.
/// <paramref name="Step"/>: set after a spoken yes, the amount to say or click.</summary>
public sealed record PaymentConsent(string Id, string? RunId, string Text, bool ButtonsOnly = false, AmountStep? Step = null);

/// <summary>The <c>consent_step</c> event (ConsentStep.swift): the amount as the question said it, whether it can be said
/// (false: click only), when the step ends (UTC), and why the last words did not confirm it.</summary>
public sealed record AmountStep(string? Amount, bool Voice, DateTime Until, string? Retry);

/// <summary>
/// A payment the service holds until the user answers (docs/payment-consent.md), as macOS HUDModel+Consent.swift. The bar
/// shows the question, speaks it in the online voice when voice feedback is on, and passes the answer on: a click, or the
/// user's own words after the question has been played. Agreeing lets that one step through. Decline, Stop, Esc, closing
/// the bar or 60 s without an answer do not pay, and the service ends the task with an explanation.
/// </summary>
public sealed partial class HudModel
{
    ConsentClient? consentClient;
    ConsentClient Consents => consentClient ??= new ConsentClient(serviceUrl);
    /// <summary>When the words being said began, by the first partial of an engine that has them.</summary>
    DateTime? speechBegan;
    /// <summary>When the microphone heard sound.</summary>
    readonly SpokenSounds sounds = new();
    /// <summary>Listening was opened only to hear the answer.</summary>
    bool openedForConsent;

    public PaymentConsent? Consent { get; private set; }

    /// <summary>A question opened (null) or ended (was it allowed): HudWindow shows the bar for it.</summary>
    public event Action<bool?>? ConsentChanged;

    async Task FollowConsentsAsync(CancellationToken ct)
    {
        await foreach (var ev in Consents.EventsAsync(ct)) dispatcher.TryEnqueue(() => OnConsent(ev));
    }

    void OnConsent(ConsentEvent ev)
    {
        if (ev is ConsentEvent.Asked { Consent: var held })
        {
            if (Consent?.Id == held.Id) return;
            CloseMenus(); // an open menu would hang under capsules that are gone
            Consent = held;
            Notify();
            ConsentChanged?.Invoke(null);
            _ = AskAsync(held);
        }
        else if (ev is ConsentEvent.Step s && Consent is { } asked && s.Id == asked.Id)
        {
            Consent = asked with { Step = s.Amount };
            speechBegan = null; // only what is said from now on can be the amount
            Notify();
        }
        else if (ev is ConsentEvent.Closed c && Consent is { } open && (c.Id.Length == 0 || c.Id == open.Id)) EndConsent(c.Allowed);
        else if (ev is ConsentEvent.Notice { Kind: "buttons" } n && Consent is { } shown && n.Id == shown.Id)
        {
            // Spoken answers off: the question says to click; in the amount step, the step becomes click only.
            Consent = shown with { ButtonsOnly = true, Step = shown.Step is { } shownStep ? shownStep with { Voice = false } : null };
            Notify();
        }
    }

    /// <summary>Speaks the question, then opens the answer. Without a voice nothing is said and nothing else changes.</summary>
    async Task AskAsync(PaymentConsent held)
    {
        var speech = SpeechOutput.Shared;
        var key = $"consent:{held.Id}";
        speech.Stop("payment question");
        var spoke = false;
        if (AppPrefs.Shared.SpeakReplies && await Consents.SpeechAsync(held.Id) is { } line && Consent?.Id == held.Id && AppPrefs.Shared.SpeakReplies)
        {
            speech.Words(held.Text, key);
            speech.Play(line.Pcm, line.Rate, key);
            spoke = speech.IsSpeaking;
            while (speech.IsSpeaking && Consent?.Id == held.Id) await Task.Delay(80);
        }
        if (Consent?.Id != held.Id) return;
        speechBegan = null; // what is being said now began during the question
        await Consents.AskedAsync(held.Id);
        // The bar listens for the answer where it listens by itself: voice feedback is on and so is listen-on-open.
        if (!spoke || IsListening || !AppPrefs.Shared.ListenOnOpen || Consent?.Id != held.Id) return;
        openedForConsent = true;
        StartVoice(continuous: true);
    }

    /// <summary>The Agree and Decline capsules.</summary>
    public void AnswerConsent(bool allow) => AnswerConsent(allow, null);

    /// <summary>Stop, Esc ("stopped") or closing the bar ("closed"): no payment. False when no question is open.</summary>
    public bool RefuseConsent(string reason)
    {
        if (Consent is null) return false;
        AnswerConsent(false, reason);
        return true;
    }

    void AnswerConsent(bool allow, string? reason)
    {
        if (Consent is not { } held) return;
        if (held.Id != "preview") _ = Consents.AnswerAsync(held.Id, allow, reason);
        EndConsent(allow);
    }

    void EndConsent(bool allowed)
    {
        Consent = null;
        SpeechOutput.Shared.Stop("payment answered");
        if (openedForConsent) { openedForConsent = false; EndVoice(send: false); }
        Text = "";
        Notify();
        ConsentChanged?.Invoke(allowed);
    }

    /// <summary>Every take while the question is open belongs to it: the service decides whether it is a plain yes or no,
    /// and nothing said here reaches the task as a correction. True when a question took it.</summary>
    bool ConsentHeard(string heard)
    {
        if (Consent is not { } held) return false;
        // A push-to-talk take began with the key; in voice mode, with the first words the recognizer showed.
        var began = voiceContinuous ? speechBegan : takeStarted;
        speechBegan = null;
        TimeSpan? ago = began is { } b ? DateTime.UtcNow - b : null;
        _ = Consents.HeardAsync(held.Id, heard, ago, voiceContinuous ? ago : null, sounds.Ago(DateTime.UtcNow));
        return true;
    }
}
