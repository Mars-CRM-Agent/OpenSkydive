using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>Why Windows speech recognition could not start, as far as the error tells.</summary>
public enum SpeechTrouble
{
    None,
    /// <summary>"Online speech recognition" is off (the speech privacy policy was not accepted).</summary>
    OnlineSpeechOff,
    /// <summary>Microphone access is turned off for desktop apps, or for all apps.</summary>
    MicDenied,
    /// <summary>No microphone is connected or enabled.</summary>
    NoMic,
    /// <summary>No recognizer or speech pack serves the language, or any other start failure.</summary>
    NoRecognizer,
    /// <summary>Microphone hears speech-level audio, but Windows speech produced no text (issue #136).</summary>
    NoWords,
}

/// <summary>
/// The no-words hint and its button to Settings › Voice (issue #136) are new UI that is not released yet: off unless
/// OPENSKYDIVE_VOICE_NO_WORDS_HINT=1. While off, a take with sound but no words keeps listening as before, and only
/// the switch to an installed local model applies. Turning it on for everyone is a change of <see cref="Default"/>.
/// </summary>
public static class NoWordsHint
{
    const bool Default = false;

    public static bool On => Environment.GetEnvironmentVariable("OPENSKYDIVE_VOICE_NO_WORDS_HINT") switch
    {
        "1" => true,
        "0" => false,
        _ => Default,
    };
}

/// <summary>Maps start failures of Windows speech to a <see cref="SpeechTrouble"/> and to steps the user can take.</summary>
public static class SpeechTroubles
{
    const int PrivacyStatementDeclined = unchecked((int)0x80045509);
    const int AccessDenied = unchecked((int)0x80070005);

    /// <summary>The trouble a start exception of the WinRT recognizer or SAPI points to.</summary>
    public static SpeechTrouble Classify(Exception ex, bool openingAudio = false)
    {
        if (ex.HResult == PrivacyStatementDeclined) return SpeechTrouble.OnlineSpeechOff;
        if (ex.HResult == AccessDenied || ex is UnauthorizedAccessException) return SpeechTrouble.MicDenied;
        // SAPI's SetInputToDefaultAudioDevice throws InvalidOperationException when there is no input device.
        if (openingAudio) return SpeechTrouble.NoMic;
        return SpeechTrouble.NoRecognizer;
    }

    /// <summary>Microphone access off or no microphone, checked before a take, else <see cref="SpeechTrouble.None"/>.</summary>
    public static SpeechTrouble Microphone() =>
        !RequirementsChecker.IsMicrophonePrivacyAllowed() ? SpeechTrouble.MicDenied
        : !RequirementsChecker.MicrophonePresent() ? SpeechTrouble.NoMic
        : SpeechTrouble.None;

    /// <summary>The worse of two troubles: the one the user has to fix first.</summary>
    public static SpeechTrouble Worst(SpeechTrouble a, SpeechTrouble b) => Rank(a) >= Rank(b) ? a : b;

    static int Rank(SpeechTrouble t) => t switch
    {
        SpeechTrouble.MicDenied => 4,
        SpeechTrouble.NoMic => 3,
        SpeechTrouble.OnlineSpeechOff => 2,
        SpeechTrouble.NoRecognizer => 1,
        SpeechTrouble.NoWords => 1,
        _ => 0,
    };

    /// <summary>
    /// What the user reads when no recognizer could start: the cause and where to fix it, in the app's language, with
    /// the system's error code last for support.
    /// </summary>
    public static string Guide(SpeechTrouble trouble, string languageName, string? detail)
    {
        var text = trouble switch
        {
            SpeechTrouble.MicDenied => Loc.T("Voice_MicDenied"),
            SpeechTrouble.NoMic => Loc.T("Voice_NoMic"),
            SpeechTrouble.OnlineSpeechOff => Loc.T("Voice_OnlineSpeechOffLocal"),
            SpeechTrouble.NoWords => Loc.T("Voice_NoWords"),
            _ => Loc.Format("Voice_NoRecognizer", languageName),
        };
        return Code(detail) is { } code ? $"{text} ({code})" : text;
    }

    /// <summary>The output card's button for a trouble.</summary>
    public static string FixLabel(SpeechTrouble trouble) => Loc.T(trouble switch
    {
        SpeechTrouble.MicDenied => "Voice_FixMicAccess",
        SpeechTrouble.NoMic => "Voice_FixSound",
        SpeechTrouble.OnlineSpeechOff => "Voice_FixSpeech",
        _ => "Voice_FixModel",
    });

    /// <summary>Opens the Windows Settings page that fixes a trouble (microphone privacy, sound input, speech privacy).</summary>
    public static void OpenWindowsSettings(SpeechTrouble trouble)
    {
        var uri = trouble switch
        {
            SpeechTrouble.MicDenied => "ms-settings:privacy-microphone",
            SpeechTrouble.NoMic => "ms-settings:sound",
            _ => "ms-settings:privacy-speech",
        };
        try { System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(uri) { UseShellExecute = true }); }
        catch { }
    }

    /// <summary>The "0x…" code at the end of an error like "Windows speech unavailable: … (0x8004503A)", or null.</summary>
    static string? Code(string? detail)
    {
        if (string.IsNullOrEmpty(detail)) return null;
        var at = detail.LastIndexOf("(0x", StringComparison.Ordinal);
        return at < 0 ? null : detail[(at + 1)..].TrimEnd(')');
    }
}
