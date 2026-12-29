// The agents Settings > Connected Agents offers to connect, each with the prompt that has the agent set itself
// up and the steps to do it by hand. Sources: docs/clients/<guide>.md, where each setup was verified.
import SwiftUI

struct AgentSpec: Identifiable {
    enum Kind { case desktop, cli }
    /// The client name the service logs for it: its URL carries ?client=<id>.
    let id: String
    let name: String
    let kind: Kind
    let tile: AnyView
    let summary: String
    /// Names it reports by itself (clientInfo or User-Agent), for calls made before ?client= was added.
    var aliases: [String] = []
    /// Whether its calls can be told apart in the log; false for agents whose route sets no client name.
    var detects = true
    var bundleID: String? = nil
    var guide: String? = nil
    let prompt: String
    let pasteHint: String
    let hand: [String]
    var snippet: String? = nil

    func matches(_ client: String) -> Bool {
        let c = client.lowercased()
        return c == id || aliases.contains { c.hasPrefix($0) }
    }

    var guideURL: URL? {
        guide.flatMap { URL(string: "https://github.com/Mars-CRM-Agent/OpenSkydive/blob/main/docs/clients/\($0).md") }
    }
}

@MainActor
enum AgentCatalog {
    private typealias P = AgentPrompts

    /// The agent's own icon from Resources/Brands (sources in NOTICE.md), shipped with the app.
    private static func brand(_ name: String) -> AnyView { AnyView(BrandTile(brand: name)) }

    /// An agent that edits one config file of its own, then restarts.
    private static func fileAgent(_ id: String, _ name: String, _ kind: AgentSpec.Kind, tile: AnyView, summary: String,
                                  aliases: [String], guide: String, path: String, lang: String,
                                  snippet: (String) -> String, extra: [String] = [], bundleID: String? = nil) -> AgentSpec {
        let url = P.url(id), code = P.fenced(lang, snippet(url))
        return AgentSpec(id: id, name: name, kind: kind, tile: tile, summary: summary, aliases: aliases, bundleID: bundleID, guide: guide,
                         prompt: P.compose(P.intro(name, url), [P.file(path, code)] + extra + [P.restart(name), P.check]),
                         pasteHint: String(ui: "Paste it into \(name) and send it: \(name) edits its own settings."),
                         hand: [P.handFile(path), P.handRestart(name)] + extra, snippet: snippet(url))
    }

    /// An agent that adds the server with one command of its own.
    private static func commandAgent(_ id: String, _ name: String, tile: AnyView, summary: String, aliases: [String],
                                     guide: String?, command: (String) -> String, extra: [String] = []) -> AgentSpec {
        let url = P.url(id)
        return AgentSpec(id: id, name: name, kind: .cli, tile: tile, summary: summary, aliases: aliases, guide: guide,
                         prompt: P.compose(P.intro(name, url), [P.command(P.fenced("sh", command(url)))] + extra + [P.restart(name), P.check]),
                         pasteHint: String(ui: "Paste it into \(name) and send it: \(name) runs the command itself."),
                         hand: [String(ui: "Run this in Terminal:")] + extra + [P.handRestart(name)], snippet: command(url))
    }

    /// WorkBuddy's two editions read different MCP files (docs/clients/workbuddy.md). The mainland China one is
    /// picked only when it is the sole edition installed.
    private static var workBuddy: (path: String, bundleID: String) {
        let international = "com.workbuddy.workbuddy-ai", mainland = "com.tencent.workbuddy.mac"
        func installed(_ id: String) -> Bool { NSWorkspace.shared.urlForApplication(withBundleIdentifier: id) != nil }
        return installed(mainland) && !installed(international)
            ? ("~/.workbuddy/mcp.json", mainland) : ("~/.workbuddy-ai/mcp.json", international)
    }

    static func all() -> [AgentSpec] {
        let doubao = String(ui: "Doubao (豆包工作)")
        let doubaoURL = P.url("doubao"), cindyURL = P.url("cindy")
        let doubaoForm = "服务器名称: openskydive\n传输类型: HTTP\n服务器 URL: \(doubaoURL)"
        return [
            fileAgent("deepseek-harness", "DeepSeek Harness", .cli, tile: brand("deepseek-harness"),
                      summary: String(ui: "DeepSeek's agent harness (dsh), in the terminal or its web UI."),
                      aliases: ["dsh-mcp-client"], guide: "deepseek-harness", path: "~/.dsh/cordis.patch.yml", lang: "yaml", snippet: P.dsh),
            fileAgent("workbuddy", "WorkBuddy", .desktop, tile: brand("workbuddy"),
                      summary: String(ui: "The WorkBuddy desktop agent for Mac."), aliases: ["workbuddy"], guide: "workbuddy",
                      path: workBuddy.path, lang: "json", snippet: { P.mcpServers($0) },
                      extra: [String(ui: "In WorkBuddy, open Experts · Skills · Connectors → Connectors → Custom connectors and click Trust next to openskydive.")],
                      bundleID: workBuddy.bundleID),
            AgentSpec(id: "doubao", name: doubao, kind: .desktop, tile: brand("doubao"),
                      summary: String(ui: "Doubao for Mac in work mode, through a custom connector."), bundleID: "com.bot.pc.doubao", guide: "doubao",
                      prompt: P.compose(P.intro(doubao, doubaoURL), [
                        String(ui: "Add a custom connector for it: 服务器名称 openskydive, 传输类型 HTTP, 服务器 URL \(doubaoURL), no custom headers. If you cannot add it yourself, walk me through it: 插件 · 技能 (⇧⌘S) → 添加 → 新建自定义连接器, fill in those fields and save."),
                        P.check]),
                      pasteHint: String(ui: "Paste it into a new 豆包工作 chat and send it."),
                      hand: [String(ui: "Open 插件 · 技能 (⇧⌘S) → 添加 → 新建自定义连接器, fill in the form and save:"),
                             String(ui: "管理 → 连接器 then lists openskydive with its switch on.")], snippet: doubaoForm),
            AgentSpec(id: "cindy", name: "Cindy", kind: .desktop, tile: brand("cindy"),
                      summary: String(ui: "The Cindy desktop app, for its Claude Code, Codex and Pi engines."), aliases: ["cindy"],
                      bundleID: "com.xd.cindy", guide: "cindy",
                      prompt: String(ui: "Use request_mcp_setup to open the MCP form for me: name openskydive, URL \(cindyURL), transport Streamable HTTP. It needs no credentials."),
                      pasteHint: String(ui: "Paste it into any Cindy chat: Cindy opens the form filled in; click Save."),
                      hand: [String(ui: "Settings → Tools → External tools → Add MCP server: name openskydive, transport HTTP, this URL, no token or headers. Save.")],
                      snippet: cindyURL),
            commandAgent("claude-code", "Claude Code", tile: brand("claude-code"), summary: String(ui: "Anthropic's coding agent, in the terminal or an editor."),
                         aliases: ["claude-code"], guide: nil, command: { "claude mcp add --scope user --transport http openskydive '\($0)'" }),
            commandAgent("codex", "Codex", tile: brand("codex"), summary: String(ui: "OpenAI's coding agent CLI."),
                         aliases: ["codex"], guide: nil, command: { "codex mcp add openskydive --url '\($0)'" }),
            fileAgent("opencode", "OpenCode", .cli, tile: brand("opencode"), summary: String(ui: "The open-source coding agent for the terminal."),
                      aliases: ["opencode"], guide: "opencode", path: "~/.config/opencode/opencode.json", lang: "json", snippet: P.opencode,
                      extra: [String(ui: "Run `opencode mcp list` and check that openskydive is connected.")]),
            fileAgent("oh-my-pi", "Oh My Pi", .cli, tile: brand("oh-my-pi"), summary: String(ui: "The omp coding agent."),
                      aliases: ["omp-coding-agent"], guide: "oh-my-pi", path: "~/.omp/agent/mcp.json", lang: "json", snippet: { P.mcpServers($0, timeout: 120000) }),
            fileAgent("hermes-agent", "Hermes Agent", .cli, tile: brand("hermes-agent"), summary: String(ui: "Nous Research's open-source agent."),
                      aliases: ["hermes"], guide: "hermes-agent", path: "~/.hermes/config.yaml", lang: "yaml", snippet: P.hermes,
                      extra: [String(ui: "Run `hermes mcp test openskydive` and check that it lists the tools.")]),
            commandAgent("openclaw", "OpenClaw", tile: brand("openclaw"), summary: String(ui: "The open-source personal agent."),
                         aliases: ["openclaw"], guide: "openclaw",
                         command: { "openclaw mcp add openskydive --url '\($0)' --transport streamable-http --timeout 180\nopenclaw mcp probe openskydive" }),
            orca, grokBot,
        ]
    }

    private static var orca: AgentSpec {
        let cmd = "orca plugin install https://github.com/Mars-CRM-Agent/openskydive-orca"
        return AgentSpec(id: "orca", name: "Orca", kind: .desktop, tile: brand("orca"),
                         summary: String(ui: "Orca's plugin offers OpenSkydive to every agent Orca launches."), detects: false, guide: "orca",
                         prompt: P.compose(P.intro("Orca", "http://127.0.0.1:\(AppSettings.shared.servicePort)/mcp"), [P.command(P.fenced("sh", cmd)),
                            String(ui: "Then tell me to open Orca Settings → MCP servers → From plugins and choose the agents openskydive is on for.")]),
                         pasteHint: String(ui: "Paste it into an agent running in Orca, or run the command yourself."),
                         hand: [String(ui: "In Orca, open Settings → Plugins and install OpenSkydive from the community catalog, or run:"),
                                String(ui: "Settings → MCP servers → From plugins: choose the agents and workspaces it is on for.")], snippet: cmd)
    }

    private static var grokBot: AgentSpec {
        AgentSpec(id: "grok-bot", name: "Grok Bot", kind: .desktop, tile: brand("grok-bot"),
                  summary: String(ui: "Runs in the cloud and reaches this Mac through \"Execution on this computer\"."), detects: false, guide: "grok-bot",
                  prompt: String(ui: "Read https://github.com/Mars-CRM-Agent/OpenSkydive/blob/main/docs/clients/grok-bot.md and follow its \"For Grok Bot\" part to use OpenSkydive on my local computer. Then: <your task>"),
                  pasteHint: String(ui: "Start a Grok Bot chat with it, with your task in place of <your task>. Approve each command card after reading it."),
                  hand: [String(ui: "In Grok Bot, keep Settings → Computer → Execution on this computer at \"Ask every time\".")])
    }
}
