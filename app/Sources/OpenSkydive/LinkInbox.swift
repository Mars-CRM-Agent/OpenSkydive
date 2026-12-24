// openskydive:// links that arrive before the app has finished launching.
// A link that launches the app (openskydive://bar while it is not running) reaches
// application(_:open:) before applicationDidFinishLaunching, when the command bar does not exist
// yet; handling it then unwrapped a nil HUDController. Links wait here until launch is done and are
// then handled in arrival order; after that they pass straight through.
import Foundation

struct LinkInbox {
    private(set) var ready = false
    private var held: [URL] = []

    /// The links to handle now: all of them once launch is done, none before (they are kept).
    mutating func receive(_ urls: [URL]) -> [URL] {
        if ready { return urls }
        held += urls
        return []
    }

    /// Marks launch as done and returns the links kept until then, oldest first.
    mutating func open() -> [URL] {
        ready = true
        defer { held = [] }
        return held
    }
}
