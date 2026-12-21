import ApplicationServices
import CoreGraphics
import Foundation

// Where typed text goes (TextInput+Target): a click records the text field it landed on, and
// `typetarget` reports the field the next text would go into, without typing, so the service can
// check a chat app's open chat before a message is typed (src/chatguard.js).
extension Router {
    func noteClickedField(_ app: ResolvedApp, _ req: [String: Any]) {
        let pid = app.pid
        if let idx = try? resolveIndex(req["target"], pid: pid, reqCaptureId: req["capture_id"] as? String) {
            let el = axStore.element(pid: pid, index: idx)
            ClickedField.set(pid: pid, el.flatMap { TextInput.isEditableText($0, allowUnsettable: AppResolver.isElectron(pid: pid)) ? $0 : nil })
            ClickedField.setHit(pid: pid, el)
            return
        }
        guard let pt = pointVal(req["target"]), let (win, size) = try? windowAndSize(app, req), size.width > 0, size.height > 0 else {
            ClickedField.set(pid: pid, nil)
            ClickedField.setHit(pid: pid, nil)
            return
        }
        let global = CGPoint(x: win.frame.minX + pt.x * win.frame.width / size.width, y: win.frame.minY + pt.y * win.frame.height / size.height)
        ClickedField.set(pid: pid, ClickedField.field(pid: pid, at: global))
        ClickedField.setHit(pid: pid, ClickedField.hit(pid: pid, at: global))
    }

    func typeTargetOp(_ req: [String: Any]) async throws -> [String: Any] {
        guard AXIsProcessTrusted() else { throw NativeError.permission("accessibility") }
        guard let q = req["app"] as? String, !q.isEmpty, let app = AppResolver.findRunning(q) else {
            throw NativeError.notFound("no running app named \(req["app"] as? String ?? "")")
        }
        AXHelpers.enableManualAccessibilityIfNeeded(pid: app.pid)
        let title = AXHelpers.mainWindowElement(pid: app.pid).map { AXHelpers.str($0, kAXTitleAttribute) } ?? ""
        return TextInput.targetReply(pid: app.pid, windowTitle: title)
    }
}
