// A Stop is shown at once, and sent until the service confirms the run ended (PR #228: a menu Stop took the run off
// the bar while the service went on with it). POST /agent/stop answers once the run has ended (src/agent/stopwait.js);
// a failed request or a run still going is sent again. When no attempt confirms it, the run comes back to the bar
// as running, with its Stop control, so a stop that did not take is never shown as one. Every way to stop the bar's
// run (Stop, Esc, the stop shortcut, the menu, the voice key, a spoken exit) goes through stopRun and so through here.
import Foundation

enum StopConfirm {
    static let attempts = 4
    /// Pause before attempt n (n ≥ 1); each attempt itself waits up to 5 s on the service for the run to end.
    static func backoff(_ attempt: Int) -> UInt64 { UInt64(attempt) * 300_000_000 }
}

extension HUDModel {
    /// Sends Stop for run `id` until the service confirms it ended; `activity` and `agent` restore the bar if it never does.
    func confirmStop(_ id: String?, activity line: String, agent: String?) {
        let client = client
        Task { @MainActor [weak self] in
            var last = ""
            for attempt in 0..<StopConfirm.attempts {
                if attempt > 0 { try? await Task.sleep(nanoseconds: StopConfirm.backoff(attempt)) }
                switch await client.stop(id) {
                case .ended:
                    if attempt > 0 { NSLog("OpenSkydive: stop of \(id ?? "the active run") confirmed on attempt \(attempt + 1)") }
                    return
                case .running: last = "still running"
                case .failed(let why): last = why
                }
                NSLog("OpenSkydive: stop of \(id ?? "the active run") not confirmed (attempt \(attempt + 1)): \(last)")
            }
            self?.restoreUnstopped(id, activity: line, agent: agent)
        }
    }

    /// The run did not stop: it is the bar's running run again, unless the bar has started another one since.
    func restoreUnstopped(_ id: String?, activity line: String, agent: String?) {
        NSLog("OpenSkydive: run \(id ?? "?") did not stop; showing it as running again")
        guard let id, phase != .running else { return }
        ended.remove(id)
        runID = id
        activeAgentID = agent
        phase = .running
        activity = line
        note(line)
        onRunStarted?()
    }
}
