using System.Net.Http.Json;
using System.Text.Json.Serialization;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The voice OpenSkydive speaks in (founder 2026-12-22), as VoiceOutput.swift on macOS: one catalog of Gemini and
/// Doubao voices, kept by the service (config.json agent.voice, src/agent/voiceconf.js) and shared by the Voice menu's
/// "Voice output" section, Settings &gt; Voice &gt; Voices (VoicePane.Voices.cs) and the agent, which switches it when
/// the user says "换成男声". GET /agent/voice lists the voices and the one in use, POST /agent/voice {name} picks one,
/// POST /agent/voice/preview {name, lang} returns a free sample that plays through SpeechOutput. Never a system voice.
/// </summary>
public static class VoiceOutput
{
    public sealed record Voice(
        [property: JsonPropertyName("name")] string Name,
        [property: JsonPropertyName("label")] Dictionary<string, string> Label,
        [property: JsonPropertyName("style")] Dictionary<string, string> Style,
        [property: JsonPropertyName("gender")] string Gender,
        [property: JsonPropertyName("provider")] string Provider);
    sealed record State([property: JsonPropertyName("name")] string Name, [property: JsonPropertyName("voices")] List<Voice> Voices);
    sealed record Sample([property: JsonPropertyName("audio")] string? Audio, [property: JsonPropertyName("rate")] int? Rate, [property: JsonPropertyName("error")] string? Error);

    static readonly HttpClient Http = new(new SocketsHttpHandler { UseProxy = false }) { Timeout = TimeSpan.FromSeconds(35) };
    public static string Name { get; private set; } = "";
    public static IReadOnlyList<Voice> Voices { get; private set; } = [];
    /// <summary>Raised (on a worker thread) after the list or the pick changed.</summary>
    public static event Action? Changed;

    static Uri Endpoint => new($"http://127.0.0.1:{AppPrefs.Shared.ServicePort}/agent/voice");

    public static void Refresh() => _ = Load(() => Http.GetAsync(Endpoint));

    public static void Pick(string name)
    {
        Name = name;
        Changed?.Invoke();
        _ = Load(() => Http.PostAsJsonAsync(Endpoint, new Dictionary<string, string> { ["name"] = name.Length == 0 ? "default" : name }));
    }

    /// <summary>Plays the voice's sample in the language the app shows; null when it played, else why not.</summary>
    public static async Task<string?> Preview(string name)
    {
        try
        {
            var lang = Table.StartsWith("zh") ? "zh" : "en";
            using var res = await Http.PostAsJsonAsync(new Uri(Endpoint, "voice/preview"), new Dictionary<string, string> { ["name"] = name, ["lang"] = lang });
            var sample = await res.Content.ReadFromJsonAsync<Sample>();
            if (sample?.Audio is not { Length: > 0 } audio)
                return sample?.Error is "signed_out" or "unauthorized" ? Loc.T("VoiceOutput_SignIn") : Loc.T("Voice_Unavailable");
            SpeechOutput.Shared.Stop("preview");
            SpeechOutput.Shared.Play(Convert.FromBase64String(audio), sample.Rate ?? 24000, $"preview-{name}-{Environment.TickCount64}");
            return null;
        }
        catch { return Loc.T("Voice_Unavailable"); }
    }

    static async Task Load(Func<Task<HttpResponseMessage>> send)
    {
        try
        {
            using var res = await send();
            if (!res.IsSuccessStatusCode || await res.Content.ReadFromJsonAsync<State>() is not { } s) return;
            var changed = s.Name != Name || s.Voices.Count != Voices.Count;
            Name = s.Name;
            Voices = s.Voices;
            if (changed) Changed?.Invoke();
        }
        catch { /* the service is not up yet: the menu shows no voices */ }
    }

    /// <summary>The catalog's language key for the language the app shows.</summary>
    static string Table => Loc.CurrentLanguage switch
    {
        var l when l.StartsWith("zh-Hant") || l.StartsWith("zh-TW") || l.StartsWith("zh-HK") => "zh-Hant",
        var l when l.StartsWith("zh") => "zh-Hans",
        _ => "en",
    };

    public static string Title(Voice v) => v.Name.Length == 0 ? Loc.T("VoiceOutput_Default") : v.Label.GetValueOrDefault(Table) ?? v.Label.GetValueOrDefault("en") ?? v.Name;

    /// <summary>"Female · Gemini · Calm"; without the provider, "Female · Calm" (a paired app's bar, MarsBarWords).</summary>
    public static string? Detail(Voice v, bool provider = true)
    {
        var gender = Loc.T(v.Gender == "male" ? "VoiceOutput_Male" : "VoiceOutput_Female");
        var by = !provider ? null : v.Provider == "doubao" ? Loc.T("VoiceOutput_Doubao") : "Gemini";
        var style = v.Style.GetValueOrDefault(Table) ?? v.Style.GetValueOrDefault("en");
        return string.Join(" · ", new[] { gender, by, style }.Where(s => !string.IsNullOrEmpty(s)));
    }
}
