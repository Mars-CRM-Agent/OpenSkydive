namespace OpenSkydive.CommandBar;

/// <summary>
/// Voice mode the app started by itself at launch (ShellApp.StartVoiceOnLaunch) stops after 5 minutes without an
/// accepted command: talk nearby keeps the speech gate busy, and each overheard sentence costs a recognizer burst and
/// an intent check. A run in progress (an accepted command, spoken or typed) holds the clock, and the next 5 minutes
/// start when it ends. Voice mode the user starts (voice key, waveform button) never stops this way
/// (macOS VoiceIdleClock.swift).
/// </summary>
public struct VoiceIdleClock
{
    public static readonly TimeSpan Standard = TimeSpan.FromMinutes(5);

    /// <summary>OPENSKYDIVE_LAUNCH_VOICE_IDLE_S (seconds) shortens it for end-to-end checks.</summary>
    public static TimeSpan Limit(string? env) =>
        double.TryParse(env, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var s) && s > 0
            ? TimeSpan.FromSeconds(s) : Standard;

    public TimeSpan Span { get; }
    public DateTime Deadline { get; private set; }

    public VoiceIdleClock(TimeSpan span, DateTime now) { Span = span; Deadline = now + span; }

    /// <summary>One tick; <paramref name="busy"/> while a run is in progress. True when voice mode should stop now.</summary>
    public bool Tick(DateTime now, bool busy)
    {
        if (busy) { Deadline = now + Span; return false; }
        return now >= Deadline;
    }
}
