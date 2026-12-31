using System.Text.Json;
using System.Text.Json.Nodes;

namespace OpenSkydive.Win.Shell;

public sealed class ProviderItem
{
    public JsonObject Raw { get; }

    public ProviderItem(JsonObject raw) => Raw = raw;

    public string Name
    {
        get => LooseJson.Str(Raw["name"]) ?? "";
        set => Raw["name"] = value;
    }

    public string BaseUrl
    {
        get => LooseJson.Str(Raw["baseUrl"]) ?? "";
        set => Raw["baseUrl"] = value;
    }

    public string Model
    {
        get => LooseJson.Str(Raw["model"]) ?? "";
        set => Raw["model"] = value;
    }

    public string Convention
    {
        get => LooseJson.Str(Raw["convention"]) ?? "norm1000";
        set => Raw["convention"] = value;
    }

    public bool Stream
    {
        get => LooseJson.Bool(Raw["stream"]) ?? true;
        set => Raw["stream"] = value;
    }

    public string ApiKeyEnv
    {
        get => LooseJson.Str(Raw["apiKeyEnv"]) ?? "";
        set
        {
            if (string.IsNullOrWhiteSpace(value)) Raw.Remove("apiKeyEnv");
            else Raw["apiKeyEnv"] = value.Trim();
        }
    }

    public static ProviderItem LocalDefault() => new(new JsonObject
    {
        ["name"] = "local-qwen4",
        ["baseUrl"] = "http://127.0.0.1:8130/v1",
        ["model"] = "qwen4",
        ["convention"] = "norm1000",
        ["stream"] = true,
        ["extraBody"] = new JsonObject
        {
            ["chat_template_kwargs"] = new JsonObject { ["reasoning_effort"] = "off" }
        }
    });
}

/// <summary>
/// Reads and writes %APPDATA%\OpenSkydive\config.json (or OPENSKYDIVE_CONFIG) while preserving
/// unknown keys owned by the service.
/// </summary>
public sealed class ConfigStore
{
    public static readonly string[] Conventions = ["norm1000", "norm1", "pixels"];
    public static readonly string[] Speeds = ["fast", "balanced", "thorough"];
    public static readonly string[] Deciders = ["auto", "mcp", "local"];

    private JsonObject _root = new();
    private bool _unreadable;

    public string ConfigPath { get; }
    public List<ProviderItem> Providers { get; } = [];
    public string ActiveProvider { get; set; } = "";
    public string Decider { get; set; } = "auto";
    public string AgentProvider { get; set; } = "";
    public string AntigravityModel { get; set; } = "";
    public string AntigravityEffort { get; set; } = "low";
    public string Speed { get; set; } = "balanced";
    public string Instructions { get; set; } = "";
    /// <summary>Settings &gt; Model &gt; Live video (<see cref="LiveVideo"/>).</summary>
    public bool LiveOn { get; set; }
    public string LiveModel { get; set; } = LiveVideo.DefaultModel;
    /// <summary>The picked live video service: the provider's "realtime" value, gemini-live or doubao.</summary>
    public string LiveService { get; set; } = LiveVideo.Gemini.Kind;
    /// <summary>Live video was on when the file was read: turning it off then clears agent.realtime (a hand-set one stays).</summary>
    public bool LiveWasOn { get; set; }
    /// <summary>The keyless service the Agent menu opened Settings for (LiveVideo.Apply).</summary>
    public string? LiveAskedKey;
    public string? Error { get; private set; }
    public DateTimeOffset? SavedAt { get; private set; }

    public ConfigStore()
    {
        var env = Environment.GetEnvironmentVariable("OPENSKYDIVE_CONFIG");
        var roaming = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        ConfigPath = !string.IsNullOrWhiteSpace(env) ? env : Path.Combine(roaming, "OpenSkydive", "config.json");
        Load();
    }

    public void Load()
    {
        Error = null;
        _unreadable = false;
        _root = new JsonObject();
        Providers.Clear();

        if (File.Exists(ConfigPath))
        {
            try
            {
                var node = LooseJson.Parse(File.ReadAllText(ConfigPath));
                if (node is JsonObject obj) _root = obj;
                else { Error = $"{ConfigPath} is not valid JSON."; _unreadable = true; return; }
            }
            catch (Exception ex)
            {
                Error = ex.Message;
                _unreadable = true;
                return;
            }
        }

        if (_root["providers"] is JsonArray arr && arr.Count > 0)
        {
            foreach (var item in arr)
                if (item is JsonObject po) Providers.Add(new ProviderItem(po));
        }
        if (Providers.Count == 0) Providers.Add(ProviderItem.LocalDefault());

        ActiveProvider = LooseJson.Str(_root["provider"]) ?? Providers[0].Name;
        if (!Providers.Any(p => p.Name == ActiveProvider)) ActiveProvider = Providers[0].Name;
        var agent = _root["agent"] as JsonObject ?? new JsonObject();
        Decider = LooseJson.Str(agent["decider"]) ?? "auto";
        AgentProvider = LooseJson.Str(agent["provider"]) ?? "";
        AntigravityModel = LooseJson.Str(agent["antigravityModel"]) ?? "";
        AntigravityEffort = LooseJson.Str(agent["antigravityEffort"]) ?? "low";
        Speed = LooseJson.Str(agent["speed"]) ?? "balanced";
        Instructions = LooseJson.Str(agent["instructions"]) ?? "";
        LiveVideo.Load(this, agent);
    }

    public bool Save()
    {
        if (_unreadable) return false;
        if (Providers.Count == 0) Providers.Add(ProviderItem.LocalDefault());
        for (var i = 0; i < Providers.Count; i++)
        {
            var trimmed = Providers[i].Name.Trim();
            if (string.IsNullOrEmpty(trimmed))
            {
                var wasActive = Providers[i].Name == ActiveProvider;
                var fallback = $"provider-{i + 1}";
                while (Providers.Any(p => p.Name == fallback)) fallback += "-new";
                Providers[i].Name = fallback;
                if (wasActive) ActiveProvider = fallback;
            }
            else if (trimmed != Providers[i].Name)
            {
                var old = Providers[i].Name;
                Providers[i].Name = trimmed;
                if (ActiveProvider == old) ActiveProvider = trimmed;
                if (AgentProvider == old) AgentProvider = trimmed;
            }
        }
        var liveWasOn = LiveWasOn;
        LiveVideo.Apply(this);
        if (!Providers.Any(p => p.Name == ActiveProvider)) ActiveProvider = Providers[0].Name;
        if (!string.IsNullOrEmpty(AgentProvider) && !Providers.Any(p => p.Name == AgentProvider)) AgentProvider = "";
        var arr = new JsonArray();
        foreach (var p in Providers) arr.Add(p.Raw.DeepClone());
        _root["providers"] = arr;
        _root["provider"] = ActiveProvider;

        var agent = _root["agent"] as JsonObject ?? new JsonObject();
        agent["decider"] = Decider;
        SetOrRemove(agent, "provider", AgentProvider);
        SetOrRemove(agent, "antigravityModel", AntigravityModel);
        SetOrRemove(agent, "antigravityEffort", AntigravityEffort);
        agent["speed"] = Speed;
        agent["instructions"] = Instructions;
        // The labs voice-direct switch writes the file itself (VoicePane.Labs.cs): keep what is on disk, not this copy.
        try { var disk = File.Exists(ConfigPath) ? JsonNode.Parse(File.ReadAllText(ConfigPath).TrimStart((char)0xFEFF))?["agent"]?["voiceDirect"] : null; if (disk is null) agent.Remove("voiceDirect"); else agent["voiceDirect"] = disk.DeepClone(); } catch { }
        if (LiveOn) agent["realtime"] = true;
        else if (liveWasOn) agent.Remove("realtime");
        _root["agent"] = agent;

        try
        {
            var dir = Path.GetDirectoryName(ConfigPath);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            var json = _root.ToJsonString(new JsonSerializerOptions { WriteIndented = true });
            var tmp = ConfigPath + ".tmp";
            File.WriteAllText(tmp, json);
            File.Move(tmp, ConfigPath, overwrite: true);
            SavedAt = DateTimeOffset.Now;
            Error = null;
            return true;
        }
        catch (Exception ex)
        {
            Error = ex.Message;
            return false;
        }
    }

    public ProviderItem? GetActive() => Providers.FirstOrDefault(p => p.Name == ActiveProvider) ?? Providers.FirstOrDefault();

    public void AddProvider()
    {
        var name = $"provider-{Providers.Count + 1}";
        while (Providers.Any(p => p.Name == name)) name += "-new";
        Providers.Add(new ProviderItem(new JsonObject
        {
            ["name"] = name,
            ["baseUrl"] = "http://127.0.0.1:11434/v1",
            ["model"] = "",
            ["convention"] = "pixels",
            ["stream"] = true
        }));
        ActiveProvider = name;
    }

    public void RemoveActive()
    {
        if (Providers.Count < 2) return;
        Providers.RemoveAll(p => p.Name == ActiveProvider);
        ActiveProvider = Providers[0].Name;
    }

    private static void SetOrRemove(JsonObject obj, string key, string value)
    {
        if (string.IsNullOrWhiteSpace(value)) obj.Remove(key);
        else obj[key] = value.Trim();
    }
}
