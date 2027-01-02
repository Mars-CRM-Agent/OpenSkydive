// On-screen agent cursors: one click-through small rounded pointer with an agent-name tag per
// active agent. Several agents can operate on screen at once, each moving independently and
// disappearing a few seconds after its last step. The real pointer never moves.
// A cursor of the bar's own run, or of a task beside it, leaves the running badge's pointer in its own colour and
// flies to where its agent works, one after the other; any other agent's cursor appears where it works.
import AppKit
import SwiftUI

/// The running badge's pointer, which a cursor leaves from: its tip (AppKit coordinates) and the badge's scale.
struct CursorLaunch {
    let tip: NSPoint
    let scale: CGFloat
}

@MainActor
final class CursorCompanion {
    private var cursors: [String: AgentCursor] = [:]
    private let idleTimeout: Double = 3.5
    /// Where a cursor leaves from now; nil while the running badge is away (RunBadge.departure).
    var departure: () -> CursorLaunch? = { nil }
    /// The cursors of the bar's own run, which end with it.
    private var runCursors: Set<String> = []
    private struct Flight {
        let id: String
        var agent: String
        let first: NSPoint
        var latest: NSPoint
        let ownRun: Bool
    }
    private var waiting: [Flight] = []
    private var nextLaunch: DispatchWorkItem?
    private var lastLaunch = -Double.infinity

    /// Moves or creates the cursor for `id` so its pointer tip lands on `point` (top-left main-screen points).
    /// `ownRun`: a step of the bar's own run.
    func follow(id: String, agent: String, point: CGPoint?, ownRun: Bool = false) {
        let p = point.map { NSPoint(x: $0.x, y: (NSScreen.screens.first?.frame.height ?? 0) - $0.y) }
        let ours = ownRun || SideTasks.isSide(id)
        if let cursor = cursors[id] {
            // Planning or typing with no point: the cursor stays where it is.
            if p != nil || !ours { cursor.follow(agent: agent, point: p) }
            cursor.dismiss(after: idleTimeout)
        } else if ours {
            guard let p else { return } // nothing to point at yet: no cursor beside the user's own pointer
            if let i = waiting.firstIndex(where: { $0.id == id }) {
                waiting[i].agent = agent
                waiting[i].latest = p
            } else {
                waiting.append(Flight(id: id, agent: agent, first: p, latest: p, ownRun: ownRun))
                if waiting.count == 1 { launchNext() }
            }
        } else {
            let cursor = makeCursor(id: id, agent: agent)
            cursor.follow(agent: agent, point: p)
            cursor.dismiss(after: idleTimeout)
        }
    }

    /// Sends the waiting cursors off, CursorPath.spacing apart; without a badge to leave from, at once to their targets.
    private func launchNext() {
        nextLaunch?.cancel()
        while let flight = waiting.first {
            let from = departure()
            let wait = lastLaunch + CursorPath.spacing - CACurrentMediaTime()
            if from != nil, wait > 0 {
                let work = DispatchWorkItem { [weak self] in self?.launchNext() }
                nextLaunch = work
                DispatchQueue.main.asyncAfter(deadline: .now() + wait, execute: work)
                return
            }
            waiting.removeFirst()
            let cursor = makeCursor(id: flight.id, agent: flight.agent)
            if flight.ownRun { runCursors.insert(flight.id) }
            if let from {
                cursor.depart(from: from, to: flight.first)
                lastLaunch = CACurrentMediaTime()
            }
            cursor.follow(agent: flight.agent, point: flight.latest)
            cursor.dismiss(after: idleTimeout)
        }
    }

    /// The badge is gone: what has not left it yet never does.
    func cancelWaiting() {
        nextLaunch?.cancel()
        waiting.removeAll()
    }

    /// A new run, or one that was stopped or failed: its cursors go at once and none follows.
    func clearRun() {
        cancelWaiting()
        for id in runCursors { remove(id) }
        runCursors.removeAll()
    }

    /// The bar's run ended; a finished one leaves its cursors on screen a moment longer.
    func endRun(finished: Bool) {
        guard finished else { return clearRun() }
        cancelWaiting()
        for id in runCursors { cursors[id]?.dismiss(after: 1.8) }
    }

    /// A task beside the bar's ended (SideTasks). Its planner numbers extra cursors after the task: planner:p@2#3.
    func endSide(id: String, ok: Bool) {
        let root = String(id.prefix { $0 != "#" })
        func belongs(_ key: String) -> Bool { key == root || key.hasPrefix(root + "#") }
        waiting.removeAll { belongs($0.id) }
        for key in cursors.keys.filter(belongs) {
            if ok { cursors[key]?.dismiss(after: 1.8) } else { remove(key) }
        }
    }

    /// Forgets a cursor at once, so the same agent's next one is new, and lets it fade where it is.
    private func remove(_ id: String) {
        cursors.removeValue(forKey: id)?.vanish()
    }

    /// For scripted screenshots: one cursor per agent family, plus a second Claude cursor that
    /// shows the fallback colour when a theme colour is already on screen.
    func preview() {
        guard let screen = NSScreen.main else { return }
        let top = (NSScreen.screens.first?.frame.height ?? screen.frame.height) - screen.visibleFrame.maxY
        let agents = ["Claude Code", "DeepSeek", "Codex", "WorkBuddy", "Grok Bot", "Claude Code · plan 2"]
        for (i, agent) in agents.enumerated() {
            let point = CGPoint(x: screen.visibleFrame.midX - 260 + CGFloat(i % 3) * 200, y: top + 200 + CGFloat(i / 3) * 90)
            follow(id: "preview-\(i)", agent: agent, point: point)
        }
    }

    private func makeCursor(id: String, agent: String) -> AgentCursor {
        let index = cursors.count
        let tint = CursorTint.assign(agent: agent, taken: cursors.values.map(\.tint))
        let cursor = AgentCursor(agent: agent, tint: tint, slot: index)
        cursor.onDismiss = { [weak self, weak cursor] in
            guard let self, let cursor, self.cursors[id] === cursor else { return }
            self.cursors.removeValue(forKey: id)
            self.runCursors.remove(id)
        }
        cursors[id] = cursor
        return cursor
    }

    /// The agent's colour when it is alone on screen (its theme colour); see CursorTint.
    static func accentColor(for agent: String) -> Color {
        CursorTint.preferred(for: agent).color
    }
}
