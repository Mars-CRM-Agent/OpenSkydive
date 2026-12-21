using System.Net.Http.Json;
using System.Text.Json.Serialization;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The "Voice output" section of the Voice menu (founder 2026-12-22), as VoiceOutput.swift on macOS: which Gemini Live
/// voice the live model speaks with. The service keeps it (config.json agent.voice, src/agent/voiceconf.js): GET
/// /agent/voice lists the voices and the one in use, POST /agent/voice {name} picks one, from the next task. Mars
/// changes the same setting when the user says "换个声音" (change_settings). Only a live-video planner speaks.
/// </summary>
public static class VoiceOutput
{
    public sealed record Voice([property: JsonPropertyName("name")] string Name, [property: JsonPropertyName("style")] string Style, [property: JsonPropertyName("gender")] string Gender);
    sealed record State([property: JsonPropertyName("name")] string Name, [property: JsonPropertyName("voices")] List<Voice> Voices);

    static readonly HttpClient Http = new(new SocketsHttpHandler { UseProxy = false }) { Timeout = TimeSpan.FromSeconds(4) };
    public static string Name { get; private set; } = "";
    public static IReadOnlyList<Voice> Voices { get; private set; } = [];
    /// <summary>Raised (on a worker thread) after the list or the pick changed.</summary>
    public static event Action? Changed;

    static Uri Endpoint => new($"http://127.0.0.1:{AppPrefs.Shared.ServicePort}/agent/voice");

    public static void Refresh() => _ = Load(() => Http.GetAsync(Endpoint));

    public static void Pick(string name)
    {
        Name = name;
        _ = Load(() => Http.PostAsJsonAsync(Endpoint, new Dictionary<string, string> { ["name"] = name.Length == 0 ? "default" : name }));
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

    public static string Title(Voice v) => v.Name.Length == 0 ? Loc.T("VoiceOutput_Default") : v.Name;

    public static string? Detail(Voice v) => v.Gender switch { "female" => Loc.T("VoiceOutput_Female"), "male" => Loc.T("VoiceOutput_Male"), _ => null };
}
