using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.Win.Settings;

public enum SettingsPaneId
{
    Account,
    General,
    Shortcuts,
    Voice,
    Model,
    Agents,
    Service,
    Requirements,
    /// <summary>Per-browser control switches (issue #65; macOS SettingsPane.browsers).</summary>
    Browsers,
    /// <summary>An action row, not a page: it opens the support window at once (macOS SettingsPane.support).</summary>
    Support
}

public sealed record SettingsPaneMeta(
    SettingsPaneId Id,
    string TitleKey,
    string SummaryKey,
    Color TopColor,
    Color BottomColor,
    string[] Keywords)
{
    public string Title => Loc.T(TitleKey);
    public string Summary => Loc.T(SummaryKey);
    public bool IsAction => Id == SettingsPaneId.Support;

    public bool Matches(string query)
    {
        var q = query.Trim();
        if (q.Length == 0) return true;
        if (Title.Contains(q, StringComparison.OrdinalIgnoreCase)) return true;
        return Keywords.Any(k => k.Contains(q, StringComparison.OrdinalIgnoreCase));
    }
}

public static class SettingsPanes
{
    /// <summary>Tiles wear the tone of what the pane means (macOS SettingsPane.tone, Mars CRM settings roles): account and
    /// requirements blue, preferences gray, AI capabilities purple, connections and help green.</summary>
    public static readonly SettingsPaneMeta[] All =
    [
        new(SettingsPaneId.Account, "Pane_Account", "Pane_Account_Summary",
            WindowChrome.Hex(0x1AB0FF), WindowChrome.Hex(0x0091FF),
            ["sign in", "login", "plan", "logs", "support", "memory", "登录", "账号", "套餐"]),
        new(SettingsPaneId.General, "Pane_General", "Pane_General_Summary",
            WindowChrome.Hex(0xB3B2B8), WindowChrome.Hex(0x9A9AA0),
            ["language", "startup", "login", "focus", "scale", "support", "语言", "开机", "缩放"]),
        new(SettingsPaneId.Shortcuts, "Pane_Shortcuts", "Pane_Shortcuts_Summary",
            WindowChrome.Hex(0xB3B2B8), WindowChrome.Hex(0x9A9AA0),
            ["hotkey", "keyboard", "ctrl", "space", "stop", "esc", "快捷键"]),
        new(SettingsPaneId.Voice, "Pane_Voice", "Pane_Voice_Summary",
            WindowChrome.Hex(0xC978FA), WindowChrome.Hex(0xAE4BEC),
            ["speech", "microphone", "dictation", "doubao", "vocabulary", "rewrite", "语音"]),
        new(SettingsPaneId.Model, "Pane_Model", "Pane_Model_Summary",
            WindowChrome.Hex(0xC978FA), WindowChrome.Hex(0xAE4BEC),
            ["provider", "vision", "planner", "decider", "antigravity", "api", "speed", "memory", "模型"]),
        new(SettingsPaneId.Agents, "Pane_Agents", "Pane_Agents_Summary",
            WindowChrome.Hex(0x4ED867), WindowChrome.Hex(0x2DBE4E),
            ["mcp", "antigravity", "agy", "client", "calls", "connected", "智能体"]),
        new(SettingsPaneId.Service, "Pane_Service", "Pane_Service_Summary",
            WindowChrome.Hex(0x4ED867), WindowChrome.Hex(0x2DBE4E),
            ["status", "endpoint", "port", "version", "log", "restart", "health", "服务"]),
        new(SettingsPaneId.Requirements, "Pane_Requirements", "Pane_Requirements_Summary",
            WindowChrome.Hex(0x1AB0FF), WindowChrome.Hex(0x0091FF),
            ["permissions", "requirements", "helper", "interactive", "integrity", "doctor", "权限", "环境"]),
        new(SettingsPaneId.Browsers, "Pane_Browsers", "Pane_Browsers_Summary",
            WindowChrome.Hex(0x1AB0FF), WindowChrome.Hex(0x0091FF),
            ["browser", "chrome", "edge", "firefox", "web", "浏览器", "瀏覽器", "网页"]),
        new(SettingsPaneId.Support, "Pane_Support", "General_HelpDetail",
            WindowChrome.Hex(0x4ED867), WindowChrome.Hex(0x2DBE4E),
            ["support", "help", "contact", "chat", "feedback", "客服", "帮助", "联系", "反馈"])
    ];

    public static readonly SettingsPaneId[][] Groups =
    [
        [SettingsPaneId.Account],
        [SettingsPaneId.General, SettingsPaneId.Shortcuts],
        [SettingsPaneId.Voice, SettingsPaneId.Model],
        [SettingsPaneId.Agents, SettingsPaneId.Service],
        [SettingsPaneId.Requirements, SettingsPaneId.Browsers],
        [SettingsPaneId.Support]
    ];

    public static SettingsPaneMeta Get(SettingsPaneId id) => All.First(p => p.Id == id);

    static SettingsPaneId? requested;
    /// <summary>Asks the next Settings window opening to show this page (the command bar's Voice card), as the macOS SettingsView.request.</summary>
    public static void Request(SettingsPaneId id) => requested = id;
    public static SettingsPaneId? TakeRequest() { var r = requested; requested = null; return r; }

    public static SettingsPaneId Parse(string? raw) => (raw ?? "").ToLowerInvariant() switch
    {
        "account" => SettingsPaneId.Account,
        "shortcuts" => SettingsPaneId.Shortcuts,
        "voice" => SettingsPaneId.Voice,
        "model" => SettingsPaneId.Model,
        "agents" => SettingsPaneId.Agents,
        "service" => SettingsPaneId.Service,
        "permissions" or "requirements" => SettingsPaneId.Requirements,
        "browsers" => SettingsPaneId.Browsers,
        _ => SettingsPaneId.General
    };
}
