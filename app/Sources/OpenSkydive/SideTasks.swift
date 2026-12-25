// Tasks the service runs beside the bar's own (src/agent/sched.js, config agent.concurrent): their steps carry an
// agent id ending in "@<n>" (planner:<model>@2), so they keep a row of their own in the task list while the bar runs,
// and their end shows in that row with its result instead of finishing the bar's task.
import Foundation

@MainActor
final class SideTasks {
    private var agentOf: [String: String] = [:] // run id -> agent id

    nonisolated static func isSide(_ agentID: String) -> Bool { agentID.hasPrefix("planner:") && agentID.contains("@") }

    func step(run: String?, agentID: String) {
        guard let run, Self.isSide(agentID) else { return }
        if agentOf.count > 50 { agentOf.removeAll() }
        agentOf[run] = agentID
    }

    /// The agent id of a side task's run that just ended (once), or nil for any other run.
    func ended(_ run: String?) -> String? { run.flatMap { agentOf.removeValue(forKey: $0) } }
}
