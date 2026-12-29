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
/// The quiet is counted in audio actually heard, not in clock time since the last sound: when the audio comes late (a
/// microphone or a sender held up for seconds; Windows test PC, 2026-12-28) no quiet piles up meanwhile, so half a
/// sentence is not sent as a whole one.
/// Punctuation is not used: recognizers put a full stop on a half sentence cut at a pause.
/// </summary>
internal static class UtterancePause
{
    public const double Min = 1, Max = 4, Step = 0.5, Standard = 2;
    /// <summary>Mars Voice ends a burst 2 s after its last voiced frame (src/voice/gate.js HANG) and marks that final an endpoint: the pause then
    /// counts from the speech end it implies, not from the microphone level, which a noisy room keeps "loud" until the 6 s fallback.</summary>
    public const double ServerHang = 2;
    public static double Clamp(double seconds) => Math.Clamp(Math.Round(seconds / Step) * Step, Min, Max);

    /// <summary>The partial an offline local model shows while the user speaks (src/voice/worker.js).</summary>
    public const string Speaking = "…";

    /// <summary>
    /// Joins segments: after one that ends in punctuation, a space between two Latin words or numbers and nothing
    /// between Chinese ones; after one without (a local model writes none), a comma, so the service still sees each
    /// segment as a clause. "退出" heard and then "你好" was sent as "退出你好", which is no exit (src/agent/exitcmd.js;
    /// Windows test PC, X-ASR, 2026-12-25).
    /// </summary>
    public static string Join(string[] parts)
    {
        var acc = "";
        foreach (var next in parts)
        {
            if (next.Length == 0) continue;
            if (acc.Length > 0)
            {
                bool latin = Latin(acc[^1]) && Latin(next[0]);
                acc += Ends(acc[^1]) ? (latin ? " " : "") : (latin ? ", " : "，");
            }
            acc += next;
        }
        return acc;
    }

    static bool Ends(char c) => "，,。.!！?？；;、:：".Contains(c);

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
    /// <summary>Seconds of audio heard below the speech level since the last loud chunk: the pause, in audio time.</summary>
    double quietAudio;
    /// <summary>The microphone level's slowly tracked noise floor (MicCapture levels are 0.12-1).</summary>
    double floor = 0.12;
    double basePause = UtterancePause.Standard;
    /// <summary>Mars Voice's own speech end (<see cref="UtterancePause.ServerHang"/>), or null.</summary>
    DateTime? serverEnded;
    /// <summary>The shown text the service judged an exit (src/agent/exitcmd.js), or "": see <see cref="ExitDue"/>.</summary>
    string exitCandidate = "";
    /// <summary>Brief quiet after a finalized exit so a leading "Stop," does not fire while the user is still speaking
    /// a follow-up; a bare exit already has >= 0.8 s of silence when finalized.</summary>
    public const double ExitQuiet = 0.3;

    public void Reset(double pause)
    {
        committed.Clear();
        segment = "";
        lastWords = DateTime.UtcNow;
        lastSound = DateTime.MinValue;
        Burst = WordsOnset = DateTime.MinValue;
        quietAudio = 0;
        basePause = UtterancePause.Clamp(pause);
        serverEnded = null;
        exitCandidate = "";
    }

    /// <summary>The service's word list on a shown text: an exit is sent after <see cref="ExitQuiet"/>, not the full pause.</summary>
    public void ExitJudged(string shown, bool exit) { if (exit) exitCandidate = shown; else if (exitCandidate == shown) exitCandidate = ""; }

    /// <summary>
    /// The shown text is exit words alone (judged by the service), the recognizer finalized it (no live partial)
    /// (no wait for quiet: <see cref="ExitQuiet"/>). Only a final counts: a cloud recognizer's partial
    /// "退出" can arrive after "计算器" was said, while its final covers all the audio, so "退出计算器" is heard whole.
    /// </summary>
    public bool ExitDue(DateTime now, string shown, out double quiet)
    {
        var words = (now - lastWords).TotalSeconds;
        // From the microphone (or server endpoint), as Due: a cloud partial arrives late, after the speaker went quiet.
        quiet = serverEnded is DateTime ended ? (now - ended).TotalSeconds : lastSound == DateTime.MinValue ? words : (now - lastSound).TotalSeconds;
        return exitCandidate.Length > 0 && shown == exitCandidate && quiet >= ExitQuiet && segment.Length == 0;
    }

    /// <summary>A microphone level of a chunk <paramref name="seconds"/> long: well above the noise floor is sound, anything
    /// else adds to the quiet heard. A steady noise raises the floor within about 10 s.</summary>
    public void Hear(double level, double seconds = 0.1)
    {
        floor = level < floor ? level : floor + (level - floor) * 0.002;
        if (level > Math.Max(0.3, floor * 2.5))
        {
            var now = DateTime.UtcNow;
            if ((now - lastSound).TotalSeconds > 0.25) Burst = now;
            lastSound = now;
            quietAudio = 0;
        }
        else quietAudio += seconds;
    }

    /// <summary>When the latest run of sound began (after a quarter second of quiet): the onset of the words heard last,
    /// which the echo check compares with when the voice stopped (<see cref="SpeechOutput.QuietMs"/>, src/agent/echo-reply.js).</summary>
    public DateTime Burst { get; private set; } = DateTime.MinValue;

    /// <summary>When the sound of the latest new words began (<see cref="Burst"/> as they arrived): echo-reply timing.</summary>
    public DateTime WordsOnset { get; private set; } = DateTime.MinValue;

    /// <summary>A live partial; returns what the bar shows.</summary>
    public string Partial(string partial)
    {
        // A partial emptied after a finalization is no new word: the pause still counts from the last one.
        if (partial != segment && partial.Length > 0) { lastWords = DateTime.UtcNow; WordsOnset = Burst; serverEnded = null; }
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
        if (utterance.Length > 0) WordsOnset = Burst;
        committed.Add(utterance);
        return UtterancePause.Join([.. committed]);
    }

    /// <summary>Mars Voice marked the last utterance an endpoint: its gate heard the speech end <see cref="UtterancePause.ServerHang"/> ago.</summary>
    public void Endpoint() => serverEnded = DateTime.UtcNow.AddSeconds(-UtterancePause.ServerHang);

    /// <summary>The joined text is due to be sent; <paramref name="quiet"/> is the pause it waited.</summary>
    public bool Due(DateTime now, out double quiet)
    {
        var words = (now - lastWords).TotalSeconds;
        // The quiet heard since the last sound, in audio: audio that has not come yet is no quiet.
        var heard = lastSound == DateTime.MinValue ? words : quietAudio;
        // Sound that goes on without new words for long (music, a noisy room) does not hold it forever.
        quiet = serverEnded is DateTime ended ? (now - ended).TotalSeconds : words > basePause + 6 ? words : heard;
        if (committed.Count == 0 && segment.Length == 0) return false;
        return UtterancePause.DeliversNow(segment, quiet, basePause);
    }

    /// <summary>The joined utterances and the live partial, without the speaking placeholder; then starts over.</summary>
    public string Take()
    {
        var text = UtterancePause.Join([.. committed, segment == UtterancePause.Speaking ? "" : segment]);
        exitCandidate = "";
        committed.Clear();
        segment = "";
        serverEnded = null;
        return text;
    }
}

/// <summary>
/// Watches a system speech take (Windows speech / SAPI) for speech-level microphone audio that produces no
/// hypothesis or utterance (issue #136): tracks active speech in a sliding <see cref="WindowSeconds"/> window,
/// resets after <see cref="QuietResetSeconds"/> of quiet when below <see cref="MinSpeechSeconds"/> so sparse
/// clicks or door slams never accumulate, and triggers <see cref="Due"/> after <see cref="MinSpeechSeconds"/> of
/// speech in the window and <see cref="WaitSeconds"/> elapsed with no words.
/// </summary>
internal sealed class SilentSpeechWatch
{
    public const double MinSpeechSeconds = 1.2;
    public const double WaitSeconds = 4.5;
    public const double WindowSeconds = 6.0;
    public const double QuietResetSeconds = 2.0;
    readonly List<(DateTime At, double Dt)> samples = [];
    double floor = 0.12;
    DateTime? firstSpeech;
    DateTime lastSound = DateTime.MinValue;
    DateTime lastSample = DateTime.MinValue;
    bool disabled = true;

    public void Reset(bool enabled)
    {
        samples.Clear();
        floor = 0.12;
        firstSpeech = null;
        lastSound = DateTime.MinValue;
        lastSample = DateTime.MinValue;
        disabled = !enabled;
    }

    public void NoteWords() => disabled = true;

    public bool HadSpeech(DateTime now)
    {
        if (disabled) return false;
        Prune(now);
        return WindowSpeech() >= MinSpeechSeconds;
    }

    public void Hear(double level, DateTime now)
    {
        if (disabled) return;
        Prune(now);
        floor = level < floor ? level : floor + (level - floor) * 0.002;
        if (level > Math.Max(0.3, floor * 2.5))
        {
            firstSpeech ??= now;
            lastSound = now;
            if (lastSample != DateTime.MinValue)
            {
                var dt = (now - lastSample).TotalSeconds;
                if (dt > 0 && dt <= 0.5) samples.Add((now, dt));
            }
        }
        else if (lastSound != DateTime.MinValue && (now - lastSound).TotalSeconds >= QuietResetSeconds && WindowSpeech() < MinSpeechSeconds)
        {
            samples.Clear();
            firstSpeech = null;
            lastSound = DateTime.MinValue;
        }
        lastSample = now;
    }

    public bool Due(DateTime now, out double elapsed)
    {
        elapsed = 0;
        if (disabled) return false;
        Prune(now);
        if (samples.Count == 0) { firstSpeech = null; return false; }
        if (lastSound != DateTime.MinValue && (now - lastSound).TotalSeconds >= QuietResetSeconds && WindowSpeech() < MinSpeechSeconds)
        {
            samples.Clear();
            firstSpeech = null;
            lastSound = DateTime.MinValue;
            return false;
        }
        if (firstSpeech is not { } start || WindowSpeech() < MinSpeechSeconds) return false;
        elapsed = (now - start).TotalSeconds;
        return elapsed >= WaitSeconds;
    }

    void Prune(DateTime now)
    {
        samples.RemoveAll(s => (now - s.At).TotalSeconds > WindowSeconds);
        if (samples.Count == 0 && (lastSound == DateTime.MinValue || (now - lastSound).TotalSeconds >= QuietResetSeconds))
            firstSpeech = null;
    }

    double WindowSpeech()
    {
        double sum = 0;
        foreach (var s in samples) sum += s.Dt;
        return sum;
    }
}
