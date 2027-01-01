using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The voice key picked in Settings (Left Alt by default) works anywhere: a tap opens the bar and starts
/// voice mode, or ends it and sends the take in progress; a hold talks until the key is released. While
/// the bar's task runs, a tap stops it and reopens the bar listening for a new instruction; a hold still steers it
/// (macOS HUDController.watchVoiceKey).
/// </summary>
public sealed partial class HudWindow
{
    (bool WasVisible, string Draft)? beforeHold;

    void WatchVoiceKey()
    {
        Model.ConsentChanged += OnConsentChanged; // HudWindow.Consent.cs
        voiceKey.Tapped += TapVoiceKey;
        voiceKey.HoldStarted += () => { if (Model.IsListening) return; beforeHold = (visible, Model.Text); if (Model.Consent is null) Show(takeKey: true, listenOnOpen: false); Model.StartVoice(continuous: false); };
        voiceKey.HoldEnded += () => { if (Model.IsListening) Model.ToggleListening(); };
        voiceKey.HoldAborted += () =>
        {
            if (beforeHold is not { } b) return;
            beforeHold = null;
            if (Model.Consent is not null) { Model.EndVoice(send: false); return; } // a shortcut is no answer to a payment
            if (Model.IsListening) Model.Stop();
            Model.Text = b.Draft; Model.FieldHeard = false; // what was in the field before the take
            if (!b.WasVisible && !Model.IsBusy) Hide();
        };
        WatchChosenVoiceKey();
        AppPrefs.Shared.Changed += () => window.DispatcherQueue.TryEnqueue(WatchChosenVoiceKey);
    }

    /// <summary>What a tap of the voice key does; also run by OPENSKYDIVE_VOICE_TAPS in scripted checks.</summary>
    internal void TapVoiceKey()
    {
        // While a payment question is open the key opens or ends listening for the answer.
        if (Model.Consent is not null) { Model.ToggleListening(); return; }
        if (Model.Phase == HudPhase.Running)
        {
            // A tap during a run is the Stop button, as on macOS: it stops the task and voice mode, and a
            // correction take in progress is dropped with the run it was meant for; listening does not restart.
            Model.Stop();
            return;
        }
        if (Model.IsListening) Model.ToggleListening();
        else { Show(takeKey: true); Model.StartVoice(continuous: true); }
    }

    string? watchedVoiceKey;

    /// <summary>Watches the key picked in Settings (AppPrefs.VoiceKey); a save that keeps it changes nothing.</summary>
    void WatchChosenVoiceKey()
    {
        var code = AppPrefs.Shared.VoiceKey;
        if (code == watchedVoiceKey) return;
        watchedVoiceKey = code;
        voiceKey.Watch(ChoiceFor(code));
    }

    internal static VoiceKeyChoice ChoiceFor(string code) => code switch
    {
        "LeftCtrl" => VoiceKeyChoice.LeftControl,
        "RightCtrl" => VoiceKeyChoice.RightControl,
        "RightAlt" => VoiceKeyChoice.RightAlt,
        "Off" => VoiceKeyChoice.Off,
        _ => VoiceKeyChoice.LeftAlt,
    };
}
