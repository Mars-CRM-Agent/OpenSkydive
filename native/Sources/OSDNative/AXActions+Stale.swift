import ApplicationServices
import Foundation
import OSDNativeSupport

// A click on a list item whose index went stale is refused (StaleItem): the text it shows now is
// not what the dump the planner read showed for that index.
extension AXActions {
    static func refuseStale(_ el: AXUIElement, index: Int, pid: pid_t, store: AXStore) throws {
        if let modal = activeModalOverlay(pid: pid), !isDescendant(el, of: modal) {
            let role = AXHelpers.str(el, kAXRoleAttribute)
            throw NativeError.invalidArgs(
                "element \(index) (\(role)) is occluded by an active modal dialog/sheet. " +
                "Nothing was clicked: dismiss or interact with the modal first, then observe again."
            )
        }
        guard StaleItem.tracksValue(role: AXHelpers.str(el, kAXRoleAttribute)) else { return }
        let msg = StaleItem.refusal(index: index, dumped: store.label(pid: pid, index: index),
                                    now: AXTree.shownValue(el), inRow: inRow(el))
        if let msg { throw NativeError.invalidArgs(msg) }
    }

    private static func activeModalOverlay(pid: pid_t) -> AXUIElement? {
        guard let win = AXHelpers.mainWindowElement(pid: pid) else { return nil }
        if let sheets = AXHelpers.attr(win, "AXSheets") as? [AXUIElement], let top = sheets.last {
            return top
        }
        var queue: [(AXUIElement, Int)] = [(win, 0)]
        var visited = 0
        while !queue.isEmpty && visited < 600 {
            let (cur, depth) = queue.removeFirst()
            visited += 1
            let role = AXHelpers.str(cur, kAXRoleAttribute)
            let subrole = AXHelpers.str(cur, kAXSubroleAttribute)
            let rd = AXHelpers.str(cur, kAXRoleDescriptionAttribute).lowercased()
            let isModal = AXHelpers.bool(cur, "AXModal") == true
            if isModal || role == "AXSheet" || subrole == "AXDialog" || rd == "dialog" || rd == "alert dialog" {
                return cur
            }
            if depth < 16 {
                for c in AXHelpers.children(cur) { queue.append((c, depth + 1)) }
            }
        }
        return nil
    }

    private static func isDescendant(_ el: AXUIElement, of ancestor: AXUIElement) -> Bool {
        var cur: AXUIElement? = el
        for _ in 0..<24 {
            guard let node = cur else { return false }
            if CFEqual(node, ancestor) { return true }
            cur = AXHelpers.attr(node, kAXParentAttribute).map { $0 as! AXUIElement }
        }
        return false
    }

    /// True when a row is among the element's three nearest ancestors.
    private static func inRow(_ el: AXUIElement) -> Bool {
        var cur = el
        for _ in 0..<3 {
            guard let p = AXHelpers.attr(cur, kAXParentAttribute), CFGetTypeID(p) == AXUIElementGetTypeID() else { return false }
            cur = p as! AXUIElement
            if AXHelpers.str(cur, kAXRoleAttribute) == "AXRow" { return true }
        }
        return false
    }
}
