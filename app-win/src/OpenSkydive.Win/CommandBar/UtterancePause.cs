namespace OpenSkydive.CommandBar;

/// <summary>
/// When voice mode sends what was heard (issue #49), as macOS <c>SpeechInput+Pause.swift</c>. Recognizers end an
/// utterance at a short pause of their own (Doubao's server VAD after 1 s, a local model after 0.5 to 1 s, Windows
/// dictation at its own pauses), which is shorter than a speaker thinking mid-instruction. So in voice mode their
/// utterances are joined (<see cref="UtteranceJoiner"/>), and the joined text is sent once the speaker has been
/// quiet for the user's pause (<c>AppPrefs.VoicePause</c>: 2 s by default, 1-4 s in Settings &gt; Voice) and the
/// recognizer has finalized what it heard. Quiet is measured from the microphone (the last sound above the room's
/// noise floor), not from recognizer timing: a cloud recognizer shows the first word after a pause half a second
/// late and a local model decodes a second behind. Only when the level is unknown does the last new word stand in.
/// Punctuation is not used: recognizers put a full stop on a half sentence cut at a pause.
/// </summary>
internal static class UtterancePause
{
    public const double Min = 1, Max = 4, Step = 0.5, Standard = 2;
    public static double Clamp(double seconds) => Math.Clamp(Math.Round(seconds / Step) * Step, Min, Max);

    /// <summary>The partial an offline local model shows while the user speaks (src/voice/worker.js).</summary>
    public const string Speaking = "…";

    /// <summary>Joins segments: a space between two Latin words or numbers, nothing between Chinese ones.</summary>
    public static string Join(string[] parts)
    {
        var acc = "";
        foreach (var next in parts)
        {
            if (next.Length == 0) continue;
            if (acc.Length > 0 && Latin(acc[^1]) && Latin(next[0])) acc += " ";
            acc += next;
        }
        return acc;
    }

    static bool Latin(char c) => c < 128 && (char.IsLetterOrDigit(c) || ",.?!;:".Contains(c));

    /// <summary>
    /// Whether the joined text is sent now. <paramref name="quiet"/>: seconds without new words or sound;
    /// <paramref name="segment"/>: the live partial, waited for unless it stopped changing for 4 s more (a stuck
    /// stream), and never while it is only the speaking placeholder.
    /// </summary>
    public static bool DeliversNow(string segment, double quiet, double pause)
    {
        if (quiet <= pause) return false;
        if (segment.Length == 0) return true;
        return segment != Speaking && quiet > pause + 4;
    }
}

/// <summary>Voice mode's utterances since the last one sent, the live partial and when speech was last heard.</summary>
internal sealed class UtteranceJoiner
{
    readonly List<string> committed = [];
    string segment = "";
    DateTime lastWords = DateTime.UtcNow;
    DateTime lastSound = DateTime.MinValue;
    /// <summary>The microphone level's slowly tracked noise floor (MicCapture levels are 0.12-1).</summary>
    double floor = 0.12;
    double basePause = UtterancePause.Standard;

    public void Reset(double pause)
    {
        committed.Clear();
        segment = "";
        lastWords = DateTime.UtcNow;
        lastSound = DateTime.MinValue;
        basePause = UtterancePause.Clamp(pause);
    }

    /// <summary>A microphone level: well above the noise floor is sound. A steady noise raises the floor within about 10 s.</summary>
    public void Hear(double level)
    {
        floor = level < floor ? level : floor + (level - floor) * 0.002;
        if (level > Math.Max(0.3, floor * 2.5)) lastSound = DateTime.UtcNow;
    }

    /// <summary>A live partial; returns what the bar shows.</summary>
    public string Partial(string partial)
    {
        // A partial emptied after a finalization is no new word: the pause still counts from the last one.
        if (partial != segment && partial.Length > 0) lastWords = DateTime.UtcNow;
        segment = partial;
        return UtterancePause.Join([.. committed, partial]);
    }

    /// <summary>A recognizer-final utterance, held with the ones before it; returns what the bar shows.</summary>
    public string Commit(string utterance)
    {
        // No words before it (Mars Voice, an offline model's placeholder): the speech ended with the last sound.
        if (segment.Length == 0 || segment == UtterancePause.Speaking)
            lastWords = lastSound > lastWords && lastSound <= DateTime.UtcNow ? lastSound : DateTime.UtcNow;
        segment = "";
        committed.Add(utterance);
        return UtterancePause.Join([.. committed]);
    }

    /// <summary>The joined text is due to be sent; <paramref name="quiet"/> is the pause it waited.</summary>
    public bool Due(DateTime now, out double quiet)
    {
        var words = (now - lastWords).TotalSeconds;
        var heard = lastSound == DateTime.MinValue ? words : (now - lastSound).TotalSeconds;
        // Sound that goes on without new words for long (music, a noisy room) does not hold it forever.
        quiet = words > basePause + 6 ? words : heard;
        if (committed.Count == 0 && segment.Length == 0) return false;
        return UtterancePause.DeliversNow(segment, quiet, basePause);
    }

    /// <summary>The joined utterances and the live partial, without the speaking placeholder; then starts over.</summary>
    public string Take()
    {
        var text = UtterancePause.Join([.. committed, segment == UtterancePause.Speaking ? "" : segment]);
        committed.Clear();
        segment = "";
        return text;
    }
}

/// <summary>
/// Watches a system speech take (Windows speech / SAPI) for speech-level microphone audio that produces no
/// hypothesis or utterance (issue #136): after <see cref="MinSpeechSeconds"/> of sound above the adaptive noise floor
/// and <see cref="WaitSeconds"/> elapsed with no words, <see cref="Due"/> returns true so <see cref="VoiceInput"/>
/// can fall back to an installed local model or guide the user to Settings &gt; Voice.
/// </summary>
internal sealed class SilentSpeechWatch
{
    public const double MinSpeechSeconds = 1.2;
    public const double WaitSeconds = 4.5;
    double floor = 0.12;
    double activeSeconds;
    DateTime? firstSpeech;
    DateTime lastSample = DateTime.MinValue;
    bool disabled = true;

    public void Reset(bool enabled)
    {
        floor = 0.12;
        activeSeconds = 0;
        firstSpeech = null;
        lastSample = DateTime.MinValue;
        disabled = !enabled;
    }

    public void NoteWords() => disabled = true;
    public bool HadSpeech => !disabled && activeSeconds >= MinSpeechSeconds;

    public void Hear(double level, DateTime now)
    {
        if (disabled) return;
        floor = level < floor ? level : floor + (level - floor) * 0.002;
        if (level > Math.Max(0.3, floor * 2.5))
        {
            firstSpeech ??= now;
            if (lastSample != DateTime.MinValue)
            {
                var dt = (now - lastSample).TotalSeconds;
                if (dt > 0 && dt <= 0.5) activeSeconds += dt;
            }
        }
        lastSample = now;
    }

    public bool Due(DateTime now, out double elapsed)
    {
        elapsed = 0;
        if (disabled || firstSpeech is not { } start || activeSeconds < MinSpeechSeconds) return false;
        elapsed = (now - start).TotalSeconds;
        return elapsed >= WaitSeconds;
    }
}
