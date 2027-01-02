// The bar's run on screen: the bar folds into the running badge (RunBadge), each agent's cursor leaves from it
// (CursorCompanion), the badge keeps out of the way of the steps, and the cursors end with the run.
import AppKit

extension HUDController {
    func watchRun() {
        companion.departure = { [weak self] in self?.badge.departure() }
        badge.onHidden = { [weak self] in self?.companion.cancelWaiting() }
        model.onStep = { [weak self] id, agent, point, label, ownRun in
            guard let self else { return }
            // A direct MCP agent (`mcp:<client>`) and a task beside the bar's are tasks of their own; any other step
            // of the bar's run (its planner or delegated agent) is shown in the output card.
            let own = ownRun && !id.hasPrefix("mcp:") && !SideTasks.isSide(id)
            self.companion.follow(id: id, agent: agent, point: point, ownRun: own)
            // Any agent's step: the badge must not cover where it acts.
            if let point { self.badge.dodge(NSPoint(x: point.x, y: (NSScreen.screens.first?.frame.height ?? 0) - point.y)) }
            if own {
                self.board.remove(id: id)
                if let point { self.badge.pulse(at: point); self.output.follow(point: point) }
            } else {
                self.board.step(id: id, agent: agent, line: label)
            }
        }
        model.onRunStarted = { [weak self] in self?.companion.clearRun(); self?.collapse() }
        model.onSteered = { [weak self] in self?.collapse() }
        model.onSideEnded = { [weak self] id, ok, text in
            self?.companion.endSide(id: id, ok: ok)
            self?.board.end(id: id, ok: ok, line: text)
        }
        model.onRunEnded = { [weak self] _ in
            guard let self else { return }
            if case .finished = self.model.phase { self.companion.endRun(finished: true) } else { self.companion.endRun(finished: false) }
        }
    }

    /// A run starts or takes a correction: the bar steps aside for RunBadge (our mark and a talk capsule), in
    /// voice mode too: listening goes on, the capsule shows what is heard, and its stop control stays in reach.
    /// Summoning the bar again brings the field back, ready for typing (and listening too with listenOnOpen).
    func collapse() {
        guard model.consent == nil else { return }
        guard isVisible else { badge.sync(running: true); return }
        panel.allowsKey = false
        flight.fold(panel, depth: RunBadge.markCentre * CGFloat(settings.hudScale)) { [panel] in panel.orderOut(nil) }
        DockTile.show(open: false)
        badge.sync(running: true) // above the folding bar
    }
}
