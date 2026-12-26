// Ends that arrive before the bar knows its run's id.
//
// The bar subscribes to GET /events when its first run starts, and without a Last-Event-ID the service replays the
// events of its latest run, finished or not (src/agent/http.js), so a run that failed before the stream connected is
// not missed. Until POST /agent answers, the bar cannot tell that replay from its own run: the previous run's
// "stopped" ended the new one here while it went on in the service, and every Stop that followed was ignored
// (bench/voice-exit/manual.js, 2026-12-25). So an end with an unknown owner waits for the id and counts only if it
// is that run's.

struct EarlyEnds {
    private var held: [AgentEvent] = []

    /// Keeps `event` when it ends a run; true when the caller must not handle it yet.
    mutating func hold(_ event: AgentEvent) -> Bool {
        switch event {
        case .status(_, let state, _) where ["stopped", "error", "done"].contains(state): break
        case .final: break
        default: return false
        }
        held.append(event)
        if held.count > 20 { held.removeFirst() }
        return true
    }

    /// The held ends of run `id` (or of no run), in arrival order; the rest belonged to an earlier run.
    mutating func release(for id: String) -> [AgentEvent] {
        defer { held.removeAll() }
        return held.filter { event in
            switch event {
            case .status(let run, _, _), .final(let run, _, _, _, _): run == nil || run == id
            default: false
            }
        }
    }

    mutating func drop() { held.removeAll() }
}
