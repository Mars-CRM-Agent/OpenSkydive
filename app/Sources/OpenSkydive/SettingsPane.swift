// The Settings sidebar's panes: title, header text, tile colours and the words the sidebar search matches.
import SwiftUI

enum SettingsPane: String, CaseIterable, Identifiable, Hashable {
    case account, general, shortcuts, voice, skills, memory, model, agents, service, permissions, browsers, support
    var id: String { rawValue }

    /// Panes that open only to a signed-in account: signed out, the sidebar shows them dimmed with a lock and the
    /// page asks the user to sign in (LockedFeaturePage).
    var needsAccount: Bool { self == .skills || self == .memory }

    /// A sidebar row that acts instead of opening a page: Contact Support opens the support window at once,
    /// as Mars CRM's 联系我们 does, and the selected page stays.
    var isAction: Bool { self == .support }

    /// Sidebar groups by meaning, one tone each, separated by a gap as in System Settings.
    static let groups: [[SettingsPane]] = [[.account], [.general, .shortcuts], [.voice, .skills, .memory, .model], [.agents, .service], [.permissions, .browsers], [.support]]

    /// `--settings-tab <pane>` picks the first pane (for scripted screenshots); unknown names open General.
    static var initial: SettingsPane {
        guard let i = CommandLine.arguments.firstIndex(of: "--settings-tab"), i + 1 < CommandLine.arguments.count
        else { return .general }
        return SettingsPane(rawValue: CommandLine.arguments[i + 1]) ?? .general
    }

    /// `--settings-search <text>` starts with that search typed (for scripted screenshots).
    static var initialQuery: String {
        guard let i = CommandLine.arguments.firstIndex(of: "--settings-search"), i + 1 < CommandLine.arguments.count
        else { return "" }
        return CommandLine.arguments[i + 1]
    }

    /// `--settings-sheet <id>` opens that card's setup sheet on the first pane: an agent id on Connected Agents
    /// (AgentCatalog), a provider name on Model (ModelPreset), or "relay" for the Add a relay sheet. For scripted screenshots.
    static var initialSheet: String? {
        guard let i = CommandLine.arguments.firstIndex(of: "--settings-sheet"), i + 1 < CommandLine.arguments.count
        else { return nil }
        return CommandLine.arguments[i + 1]
    }

    var title: String {
        switch self {
        case .account: return String(ui: "Account")
        case .general: return String(ui: "General")
        case .shortcuts: return String(ui: "Shortcuts")
        case .voice: return String(ui: "Voice")
        case .skills: return String(ui: "Skills")
        case .memory: return String(ui: "Memory")
        case .model: return String(ui: "Model")
        case .agents: return String(ui: "Connected Agents")
        case .service: return String(ui: "Service")
        case .permissions: return String(ui: "Permissions")
        case .browsers: return String(ui: "Browsers")
        case .support: return String(ui: "Contact Support")
        }
    }

    /// One sentence under the page header.
    var summary: String {
        switch self {
        case .account: return String(ui: "Optional: hosted models, plans, sending logs to support, and the skills and memory that follow you across Macs.")
        case .general: return String(ui: "How OpenSkydive appears on your Mac and how it behaves while it controls apps.")
        case .shortcuts: return String(ui: "The keys that open the command bar, start voice input and stop a running task.")
        case .voice: return String(ui: "Voice models to download and use, your vocabulary and how what you say is cleaned up.")
        case .skills: return String(ui: "Step-by-step guides the agent follows when your words name a task: your own, your account's and the built-in ones.")
        case .memory: return String(ui: "What the agent remembers about you across sessions and Macs, kept in your account.")
        case .model: return String(ui: "The models that see the screen and plan each step, how the agent decides, and what it remembers.")
        case .agents: return String(ui: "Connect DeepSeek Harness, WorkBuddy, Doubao and other agents to OpenSkydive, and see which ones have called it.")
        case .service: return String(ui: "The local service that does the work: its status, endpoint, version and log.")
        case .permissions: return String(ui: "The macOS approvals OpenSkydive needs to see and control apps for you.")
        case .browsers: return String(ui: "Browsers are not controlled by default. Turn one on to let OpenSkydive click and type in it.")
        case .support: return String(ui: "Chat with the OpenSkydive team. Signed in, support sees your account; otherwise you chat as a guest.")
        }
    }

    /// Extra words the sidebar search matches, so a setting is found by what it is called inside its page.
    var keywords: [String] {
        switch self {
        case .account: return ["sign in", "login", "plan", "price", "buy", "subscription", "logs", "support", "hosted", "token", "登录", "套餐", "日志"]
        case .general: return ["language", "interface", "dock", "menu bar", "focus", "mouse", "speed", "pointer", "app switcher"]
        case .shortcuts: return ["hotkey", "keyboard", "key", "control", "fn", "stop", "command bar", "esc"]
        case .voice: return ["speech", "microphone", "listen", "dictation", "language", "apple", "doubao", "volcengine",
                             "vocabulary", "rewrite", "token", "local", "offline", "model", "download", "sherpa", "本地", "模型", "下载"]
        case .skills: return ["skill", "playbook", "trigger", "guide", "sync", "技能", "剧本", "触发词", "同步"]
        case .memory: return ["memory", "remember", "context", "notes", "history", "记忆", "上下文", "长期记忆"]
        case .model: return ["provider", "vision", "planner", "decider", "claude", "api key", "base url", "speed",
                             "instructions", "memory", "coordinates", "stream", "relay", "geek", "ollama", "local", "中转站", "极客版", "本地模型"]
        case .agents: return ["mcp", "client", "calls", "reload", "connected", "connect", "deepseek", "workbuddy", "doubao", "cindy",
                                "opencode", "claude code", "codex", "连接", "接入", "豆包"]
        case .service: return ["status", "endpoint", "port", "version", "log", "restart", "health"]
        case .permissions: return ["privacy", "screen recording", "accessibility", "microphone", "approval", "grant"]
        case .browsers: return ["browser", "safari", "chrome", "edge", "arc", "firefox", "web", "浏览器", "瀏覽器", "网页"]
        case .support: return ["support", "help", "contact", "chat", "feedback", "客服", "帮助", "联系", "反馈"]
        }
    }

    func matches(_ query: String) -> Bool {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        return q.isEmpty || title.lowercased().contains(q) || keywords.contains { $0.contains(q) }
    }

    /// What a pane means; its tile wears that meaning's tone, never a per-row hue. The roles follow Mars CRM's
    /// settings roles: account and security blue, preferences gray, AI capabilities purple, links and help green.
    enum Tone { case blue, gray, purple, green }

    var tone: Tone {
        switch self {
        case .account, .permissions, .browsers: return .blue
        case .general, .shortcuts: return .gray
        case .voice, .skills, .memory, .model: return .purple
        case .agents, .service, .support: return .green
        }
    }

    /// Tile gradient, top then bottom: the Mars Apple-style tile stops for the pane's tone.
    var tint: (top: Color, bottom: Color) {
        switch tone {
        case .blue: return (Self.hex(0x1AB0FF), Self.hex(0x0091FF))
        case .gray: return (Self.hex(0xB3B2B8), Self.hex(0x9A9AA0))
        case .purple: return (Self.hex(0xC978FA), Self.hex(0xAE4BEC))
        case .green: return (Self.hex(0x4ED867), Self.hex(0x2DBE4E))
        }
    }

    static func hex(_ v: UInt32) -> Color {
        Color(.sRGB, red: Double(v >> 16 & 0xff) / 255, green: Double(v >> 8 & 0xff) / 255, blue: Double(v & 0xff) / 255)
    }
}
