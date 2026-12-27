namespace OpenSkydive.CommandBar;

/// <summary>
/// When the microphone heard sound, for a spoken answer to a payment question (docs/payment-consent.md), as macOS
/// <c>SpokenSounds.swift</c>: a yes counts only when nothing was said right before it, and text cannot tell, since it
/// comes late and may miss a short word. The service hears Mars Voice and local models itself; Windows speech and Doubao
/// run in the app, so the app tells it. The threshold is lower than the pause's (<see cref="UtteranceJoiner"/>): a missed
/// "不" matters more here than a counted rustle. Checked by test/spoken-sounds.test.js.
/// </summary>
public sealed class SpokenSounds
{
    /// <summary>Seconds sent with an answer.</summary>
    public const double Keep = 20;
    readonly List<(DateTime From, DateTime To)> spans = [];
    double floor = 0.12; // MicCapture levels are 0.12-1
    DateTime? lastHeard;

    /// <summary>One microphone level of the audio since the level before it.</summary>
    public void Hear(double level, DateTime now)
    {
        var from = lastHeard is { } prev && (now - prev).TotalSeconds < 0.2 ? prev : now.AddSeconds(lastHeard is null ? 0 : -0.2);
        lastHeard = now;
        floor = level < floor ? level : floor + (level - floor) * 0.002;
        if (level <= floor * 1.5) return;
        if (spans.Count > 0 && (from - spans[^1].To).TotalSeconds < 0.05) spans[^1] = (spans[^1].From, now);
        else spans.Add((from, now));
        spans.RemoveAll(s => (now - s.To).TotalSeconds > Keep);
    }

    /// <summary>[[ms ago it began, ms ago it ended], …], oldest first.</summary>
    public long[][] Ago(DateTime now) =>
        [.. spans.Where(s => (now - s.To).TotalSeconds <= Keep).Select(s => new[] { Ms(now - s.From), Ms(now - s.To) })];

    static long Ms(TimeSpan t) => (long)Math.Round(t.TotalMilliseconds);
}
