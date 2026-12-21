using System.Speech.Synthesis;
using System.Text.RegularExpressions;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Spoken feedback for the command bar with Windows' built-in System.Speech synthesizer (Settings &gt; Voice &gt;
/// "Voice feedback", the bar's speaker button, or "别说话了" / "打开语音反馈"). The service decides the words
/// (src/agent/narrate.js); this class only speaks them, as SpeechOutput.swift does on macOS:
/// start and steer replace whatever is being said; progress is dropped while anything is being said (never queued);
/// result always replaces the rest. <see cref="BargeIn"/> stops speaking when a partial take holds words this voice did
/// not say (the user talking over it); <see cref="RecentLines"/> goes with each take to POST /agent/intent, which leaves
/// out a take that is only the echo (src/agent/voicecmd.js). OPENSKYDIVE_SPEECH_LOG=&lt;file&gt; appends what is said.
/// </summary>
public sealed class SpeechOutput : IDisposable
{
    public static SpeechOutput Shared { get; } = new();
    public enum Kind { Start, Steer, Progress, Result }

    const int MaxSpokenLength = 300;
    static readonly TimeSpan EchoWindow = TimeSpan.FromSeconds(5);
    static readonly Regex CodeFence = new(@"```[\s\S]*?```", RegexOptions.Compiled);
    static readonly Regex MdLink = new(@"\[([^\]]+)\]\([^)]+\)", RegexOptions.Compiled);
    static readonly Regex MdSymbols = new(@"[`*_#>]+", RegexOptions.Compiled);
    static readonly Regex MultiSpace = new(@"\s+", RegexOptions.Compiled);
    static readonly Regex Unit = new(@"[\u3400-\u9fff]|[a-z0-9]+", RegexOptions.Compiled);

    readonly object gate = new();
    readonly string? logPath = Environment.GetEnvironmentVariable("OPENSKYDIVE_SPEECH_LOG");
    readonly List<(string Text, DateTime? End)> recent = [];
    SpeechSynthesizer? synth;
    Prompt? current;
    readonly Dictionary<Prompt, string> spoken = [];

    public bool IsSpeaking { get { lock (gate) return current is not null; } }

    /// <summary>A whole reply (the result card, a recalled reply).</summary>
    public void Speak(string raw, string preferredLanguage, string uiLanguage) => Say(raw, Kind.Result, preferredLanguage, uiLanguage);

    public void Say(string raw, Kind kind, string preferredLanguage, string uiLanguage)
    {
        var text = CleanForSpeech(raw);
        if (text.Length == 0) return;
        lock (gate)
        {
            try
            {
                var s = EnsureSynth();
                if (s is null) return;
                if (current is not null)
                {
                    if (kind == Kind.Progress) { Log($"drop progress {text}"); return; }
                    s.SpeakAsyncCancelAll();
                }
                SelectVoice(s, text, preferredLanguage, uiLanguage);
                recent.Add((text, null));
                if (recent.Count > 6) recent.RemoveRange(0, recent.Count - 6);
                Log($"speak {kind.ToString().ToLowerInvariant()} {text}");
                current = s.SpeakAsync(text);
                spoken[current] = text;
            }
            catch { }
        }
    }

    public void Stop(string reason = "stop")
    {
        lock (gate)
        {
            if (current is null) return;
            try { synth?.SpeakAsyncCancelAll(); }
            catch { }
            Log($"stop {reason}");
        }
    }

    /// <summary>What was said within the last few seconds (or is being said), for the intent check's echo filter.</summary>
    public IReadOnlyList<string> RecentLines
    {
        get
        {
            lock (gate)
            {
                var now = DateTime.UtcNow;
                return recent.Where(r => r.End is null || now - r.End.Value < EchoWindow).Select(r => r.Text).ToList();
            }
        }
    }

    /// <summary>The user talks over the voice: a partial take with at least two words (CJK characters) of its own stops
    /// it. Echo of the voice itself never does.</summary>
    public bool BargeIn(string partial)
    {
        if (!IsSpeaking) return false;
        var said = RecentLines.SelectMany(Units).ToHashSet();
        if (Units(partial).Count(u => !said.Contains(u)) < 2) return false;
        Stop($"barge-in {partial}");
        return true;
    }

    /// <summary>CJK characters one by one, Latin words and numbers whole (as src/agent/voicecmd.js units).</summary>
    public static IEnumerable<string> Units(string text) => Unit.Matches(text.ToLowerInvariant()).Select(m => m.Value);

    public static string CleanForSpeech(string raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return "";
        var s = CodeFence.Replace(raw, " ");
        s = MdLink.Replace(s, "$1");
        s = MdSymbols.Replace(s, " ");
        s = MultiSpace.Replace(s, " ").Trim();
        if (s.Length <= MaxSpokenLength) return s;
        var prefix = s[..MaxSpokenLength];
        var end = prefix.LastIndexOfAny(['。', '.', '!', '！', '?', '？', '\n']);
        return end > MaxSpokenLength / 3 ? prefix[..(end + 1)] : prefix;
    }

    SpeechSynthesizer? EnsureSynth()
    {
        if (synth is not null) return synth;
        try
        {
            var created = new SpeechSynthesizer();
            created.SetOutputToDefaultAudioDevice();
            created.SpeakCompleted += (_, e) => Ended(e.Prompt, e.Cancelled ? "cancelled" : "done");
            created.SpeakStarted += (_, _) => { lock (gate) Log("audible"); }; // first sound, for latency in the e2e logs
            synth = created;
            return synth;
        }
        catch { return null; }
    }

    void Ended(Prompt prompt, string how)
    {
        lock (gate)
        {
            if (ReferenceEquals(prompt, current)) current = null;
            if (!spoken.Remove(prompt, out var text)) return;
            var i = recent.FindLastIndex(r => r.End is null && r.Text == text);
            if (i >= 0) recent[i] = (recent[i].Text, DateTime.UtcNow);
            Log($"{how} {text}");
        }
    }

    void Log(string line)
    {
        if (string.IsNullOrEmpty(logPath)) return;
        try { File.AppendAllText(logPath, $"{DateTime.UtcNow:O} {line}\n"); }
        catch { }
    }

    static void SelectVoice(SpeechSynthesizer s, string text, string preferredLanguage, string uiLanguage)
    {
        try
        {
            var voices = s.GetInstalledVoices().Where(v => v.Enabled).ToList();
            if (voices.Count == 0) return;
            InstalledVoice? match;
            if (ContainsCjk(text))
            {
                var traditional = uiLanguage.Equals("zh-Hant", StringComparison.OrdinalIgnoreCase)
                    || preferredLanguage.Contains("hant", StringComparison.OrdinalIgnoreCase)
                    || preferredLanguage.Contains("tw", StringComparison.OrdinalIgnoreCase)
                    || preferredLanguage.Contains("hk", StringComparison.OrdinalIgnoreCase);
                string[] targets = traditional ? ["zh-TW", "zh-HK", "zh-CN", "zh"] : ["zh-CN", "zh-TW", "zh"];
                match = FindByPrefixes(voices, targets);
            }
            else
            {
                var en = preferredLanguage.StartsWith("en", StringComparison.OrdinalIgnoreCase) ? preferredLanguage.Replace('_', '-') : "en-US";
                match = FindByPrefixes(voices, [en, "en"]);
            }
            if (match is not null) s.SelectVoice(match.VoiceInfo.Name);
        }
        catch { }
    }

    static InstalledVoice? FindByPrefixes(List<InstalledVoice> voices, string[] prefixes)
    {
        foreach (var p in prefixes)
        {
            var hit = voices.FirstOrDefault(v => v.VoiceInfo.Culture.Name.StartsWith(p, StringComparison.OrdinalIgnoreCase));
            if (hit is not null) return hit;
        }
        return null;
    }

    static bool ContainsCjk(string text) => text.Any(ch => ch is (>= '\u4E00' and <= '\u9FFF') or (>= '\u3400' and <= '\u4DBF'));

    public void Dispose()
    {
        lock (gate)
        {
            try { synth?.SpeakAsyncCancelAll(); synth?.Dispose(); }
            catch { }
            synth = null;
        }
    }
}
