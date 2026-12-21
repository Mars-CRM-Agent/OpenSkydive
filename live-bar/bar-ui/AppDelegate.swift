import AppKit
import Carbon
import Foundation

// MARK: - Config & Models

struct IPCConfig: Codable {
    let host: String
    let port: Int
    let token: String
}

struct ApprovalItem: Codable {
    let id: String
    let category: String
    let reason: String
    let summary: String
    let app: String?
    let tool: String?
}

struct CursorState: Codable {
    let seq: Int
    let active: Bool
    let x: Double
    let y: Double
    let action: String
    let app: String
    let label: String
    let pulse: Bool?
    let ts: Double?
}

struct SSEEnvelope: Codable {
    let type: String
    let cursor: CursorState?
}

struct StatusSnapshot: Codable {
    let phase: String          // idle | running | stopping
    let state: String          // idle | planning | thinking | acting | awaiting_approval | done | stopped | error
    let detail: String?
    let lastAnswer: String?
    let elapsedMs: Int?
    let activeApp: String?
    let modelReady: Bool?
    let modelDetail: String?
    let nativeReady: Bool?
    let nativeSession: String?
    let nativeAccessibility: Bool?
    let nativeScreenRecording: Bool?
    let runId: String?
    let pendingApproval: ApprovalItem?
    let steps: Int?
    let cursor: CursorState?
}

// MARK: - Global Hotkeys (Carbon, no extra Accessibility TCC prompt needed)

weak var globalAppDelegate: AppDelegate?

func carbonHotKeyHandler(
    nextHandler: EventHandlerCallRef?,
    event: EventRef?,
    userData: UnsafeMutableRawPointer?
) -> OSStatus {
    guard let event else { return noErr }
    var hkID = EventHotKeyID()
    let status = GetEventParameter(
        event,
        EventParamName(kEventParamDirectObject),
        EventParamType(typeEventHotKeyID),
        nil,
        MemoryLayout<EventHotKeyID>.size,
        nil,
        &hkID
    )
    if status == noErr {
        DispatchQueue.main.async {
            if hkID.id == 1 {
                globalAppDelegate?.togglePanel()
            } else if hkID.id == 2 {
                globalAppDelegate?.triggerStop()
            }
        }
    }
    return noErr
}

// MARK: - Floating Non-Activating Panel

final class FloatingPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
}

final class CommandTextField: NSTextField {
    var onEscape: (() -> Void)?
    override func cancelOperation(_ sender: Any?) {
        onEscape?()
    }
}

// MARK: - Virtual AI Cursor Overlay (click-through, never touches real mouse!)

// MARK: - AppDelegate

final class AppDelegate: NSObject, NSApplicationDelegate, NSTextFieldDelegate {
    var panel: FloatingPanel!
    var statusItem: NSStatusItem!
    var inputField: CommandTextField!
    var sendButton: NSButton!
    var stopButton: NSButton!
    var statusDot: NSView!
    var statusLabel: NSTextField!
    var cursorToggleButton: NSButton!
    var badgeLabel: NSTextField!
    var answerBox: NSScrollView!
    var answerText: NSTextView!
    var approvalBox: NSView!
    var approvalTitle: NSTextField!
    var approvalBody: NSTextField!
    var allowButton: NSButton!
    var denyButton: NSButton!
    var rootStack: NSStackView!
    var visualEffect: NSVisualEffectView!

    var client: AgentClient!
    var cursorController: VirtualCursorController!
    var cursorMenuItem: NSMenuItem!
    var pollTimer: Timer?
    var latest: StatusSnapshot?
    var currentApprovalId: String?
    var hotKeyRefToggle: EventHotKeyRef?
    var hotKeyRefStop: EventHotKeyRef?
    var liveDir: URL!

    func applicationDidFinishLaunching(_ notification: Notification) {
        globalAppDelegate = self
        if let envDir = ProcessInfo.processInfo.environment["SKYDIVE_LIVE_DIR"], !envDir.isEmpty {
            liveDir = URL(fileURLWithPath: envDir)
        } else {
            // SkydiveBar.app lives in <live-bar>/bar-ui/SkydiveBar.app
            liveDir = Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent()
        }
        client = AgentClient(liveDir: liveDir)
        cursorController = VirtualCursorController()

        buildMenuBar()
        buildPanel()
        registerHotKeys()
        showPanel(focus: true)
        client.startEventStream { [weak self] cursor in
            self?.cursorController.apply(cursor)
        }
        startPolling()
    }

    func applicationWillTerminate(_ notification: Notification) {
        pollTimer?.invalidate()
        if let r = hotKeyRefToggle { UnregisterEventHotKey(r) }
        if let r = hotKeyRefStop { UnregisterEventHotKey(r) }
    }

    // MARK: Menu Bar

    func buildMenuBar() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let btn = statusItem.button {
            btn.title = "◈"
            btn.toolTip = "OpenSkydive Live Bar (Option+Space 呼出 / Option+Esc 急停)"
        }
        let menu = NSMenu()
        menu.addItem(withTitle: "呼出 / 隐藏浮窗 (⌥Space)", action: #selector(menuToggle), keyEquivalent: "")
        menu.addItem(withTitle: "立即停止当前任务 (⌥Esc)", action: #selector(menuStop), keyEquivalent: "")
        cursorMenuItem = menu.addItem(withTitle: "显示 AI 虚拟光标", action: #selector(toggleCursor), keyEquivalent: "")
        cursorMenuItem.state = .on
        menu.addItem(withTitle: "新建对话（清空旧任务记忆）", action: #selector(resetThread), keyEquivalent: "")
        menu.addItem(NSMenuItem.separator())
        menu.addItem(withTitle: "打开安全配置文件 (config.json)", action: #selector(openConfig), keyEquivalent: "")
        menu.addItem(withTitle: "打开日志目录 (logs/)", action: #selector(openLogs), keyEquivalent: "")
        menu.addItem(NSMenuItem.separator())
        menu.addItem(withTitle: "退出浮窗并停止本地任务", action: #selector(quitUI), keyEquivalent: "q")
        statusItem.menu = menu
    }

    @objc func menuToggle() { togglePanel() }
    @objc func menuStop() { triggerStop() }
    @objc func toggleCursor() {
        let next = !cursorController.enabled
        cursorController.enabled = next
        cursorMenuItem?.state = next ? .on : .off
        cursorToggleButton?.layer?.backgroundColor = (next
            ? NSColor(calibratedRed: 0.14, green: 0.62, blue: 1.0, alpha: 0.28)
            : NSColor.white.withAlphaComponent(0.10)).cgColor
        let fg = next ? NSColor(calibratedRed: 0.55, green: 0.85, blue: 1.0, alpha: 1.0) : NSColor.white.withAlphaComponent(0.55)
        cursorToggleButton?.attributedTitle = NSAttributedString(
            string: next ? "光标✓" : "光标关",
            attributes: [.foregroundColor: fg, .font: NSFont.systemFont(ofSize: 10.5, weight: .semibold)]
        )
    }
    @objc func resetThread() {
        client.post(path: "/reset", body: [:]) { [weak self] _, _ in
            self?.pollNow()
        }
    }
    @objc func openConfig() {
        NSWorkspace.shared.open(liveDir.appendingPathComponent("config.json"))
    }
    @objc func openLogs() {
        NSWorkspace.shared.open(liveDir.appendingPathComponent("logs"))
    }
    @objc func quitUI() { NSApp.terminate(nil) }

}
