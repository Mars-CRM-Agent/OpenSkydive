import ApplicationServices
import CoreGraphics
import Foundation
import OSDNativeSupport

struct ElementPoint {
    let x: Double
    let y: Double
    let label: String
}

enum AXActions {
    /// Perform an AX click action on a cached element index.
    /// Returns true if an AX action succeeded; false if the caller should fall back to coordinate pointer input.
    static func clickElement(pid: pid_t, index: Int, button: String, count: Int, store: AXStore) throws -> Bool {
        guard AXIsProcessTrusted() else {
            throw NativeError.permission("accessibility")
        }
        guard let el = store.element(pid: pid, index: index) else {
            throw NativeError.notFound("element index \(index) not in last ax snapshot")
        }
        try MenuGuard.refuseMenuTitle(el)
        if let raised = DocWindows.raise(el) { return raised } // another window of the app (DocWindows)
        try refuseStale(el, index: index, pid: pid, store: store) // a re-sorted list item (AXActions+Stale)
        let available = Set(AXHelpers.actions(el))
        if button == "right" {
            if available.contains("AXShowMenu") {
                guard AXUIElementPerformAction(el, "AXShowMenu" as CFString) == .success else { return false }
                MenuGuard.opened(el, pid: pid)
                return true
            }
            return false
        }
        // A double click opens an item that offers AXOpen (a file in a list); others get pointer input.
        guard count == 1 else {
            if ItemClick.actions(count: count).contains(where: { available.contains($0) && AXUIElementPerformAction(el, $0 as CFString) == .success }) { return true }
            // The pointer double click that follows acts only on a selected row (Shortcuts' action library).
            if let row = enclosingRow(of: el, focusable: false) { _ = trySelectRow(row, available: Set(AXHelpers.actions(row))) }
            return false
        }
        // A text field (or a button inside one) also takes the keyboard focus (AXActions+Field).
        let field = focusField(el)
        // A control with a field role is pressed, or gets a pointer click when it has no action (FieldRole).
        if field == .selfField {
            let next = FieldRole.afterFocus(takesText: takesText(el), pressable: available.contains("AXPress"))
            if next == .press, AXUIElementPerformAction(el, "AXPress" as CFString) == .success { MenuGuard.opened(el, pid: pid) }
            return next != .pointer
        }

        // A cell that cannot be selected on its own in a list of rows selects its row (AXActions+Row).
        if isRowOrSelectableCell(el) { return trySelectRow(el, available: available) || selectCellRow(el) == true }
        // A label, icon or unfocusable name field in a row selects the row (ItemClick), never opens it.
        if let row = enclosingRow(of: el, focusable: field != .none), trySelectRow(row, available: Set(AXHelpers.actions(row))) { return true }

        for action in ItemClick.actions(count: 1) where available.contains(action) {
            if AXUIElementPerformAction(el, action as CFString) == .success {
                MenuGuard.opened(el, pid: pid)
                return true
            }
        }
        return field == .parentField
    }

    private static func enclosingRow(of el: AXUIElement, focusable: Bool) -> AXUIElement? {
        guard ItemClick.selectsRow(role: AXHelpers.str(el, kAXRoleAttribute), focusable: focusable) else { return nil }
        var cur: AXUIElement? = el
        for _ in 0..<3 {
            guard let p = cur.flatMap({ AXHelpers.attr($0, kAXParentAttribute) }) else { return nil }
            let pEl = p as! AXUIElement
            if AXHelpers.str(pEl, kAXRoleAttribute) == "AXRow" { return pEl }
            cur = pEl
        }
        return nil
    }

    private static func isRowOrSelectableCell(_ el: AXUIElement) -> Bool {
        let role = AXHelpers.str(el, kAXRoleAttribute)
        if role == "AXRow" || role == "AXCell" || role == "AXGenericElement" {
            return true
        }
        let roleDesc = AXHelpers.str(el, kAXRoleDescriptionAttribute).lowercased()
        if roleDesc == "row" || roleDesc == "cell" || roleDesc == "generic element" {
            return true
        }
        if let parent = AXHelpers.attr(el, kAXParentAttribute) {
            let pRole = AXHelpers.str(parent as! AXUIElement, kAXRoleAttribute)
            if pRole == "AXTable" || pRole == "AXOutline" || pRole == "AXList" || pRole == "AXCollection" {
                return true
            }
        }
        return false
    }

    /// Perform an AX scroll action on a cached element index (or its nearest scrollable ancestor).
    /// Returns true if an AX scroll action succeeded; false if the caller should fall back to coordinate pointer input.
    static func scrollElement(pid: pid_t, index: Int, direction: String, pages: Double, store: AXStore) throws -> Bool {
        guard AXIsProcessTrusted() else {
            throw NativeError.permission("accessibility")
        }
        guard let el = store.element(pid: pid, index: index) else {
            throw NativeError.notFound("element index \(index) not in last ax snapshot")
        }
        let dirKey = direction.lowercased()
        let actionNames: [String]
        let scrollDir: ScrollDirection
        switch dirKey {
        case "up": actionNames = ["AXScrollUpByPage", "AXDecrement"]; scrollDir = .up
        case "down": actionNames = ["AXScrollDownByPage", "AXIncrement"]; scrollDir = .down
        case "left": actionNames = ["AXScrollLeftByPage", "AXDecrement"]; scrollDir = .left
        case "right": actionNames = ["AXScrollRightByPage", "AXIncrement"]; scrollDir = .right
        default: throw NativeError.invalidArgs("unsupported scroll direction: \(direction)")
        }

        let steps = max(1, Int(pages.rounded()))
        let isVertical = (scrollDir == .up || scrollDir == .down)
        let delta = (scrollDir == .down || scrollDir == .right) ? 0.25 * pages : -0.25 * pages
        var cur: AXUIElement? = el
        var scrollContainer: AXUIElement?
        var depth = 0
        while let node = cur, depth < 8 {
            if scrollContainer == nil {
                let role = AXHelpers.str(node, kAXRoleAttribute)
                if role == "AXScrollArea" || role == "AXWebArea" { scrollContainer = node }
            }
            let available = Set(AXHelpers.actions(node))
            for action in actionNames where available.contains(action) {
                var ok = false
                for _ in 0..<steps {
                    if AXUIElementPerformAction(node, action as CFString) == .success {
                        ok = true
                    }
                }
                if ok { return true }
            }
            // Fallback for AXScrollArea: adjust its scroll bar's AXValue directly.
            let barAttr = isVertical ? kAXVerticalScrollBarAttribute : kAXHorizontalScrollBarAttribute
            if let barObj = AXHelpers.attr(node, barAttr) {
                let bar = barObj as! AXUIElement
                if let curNum = AXHelpers.attr(bar, kAXValueAttribute) as? NSNumber {
                    let next = min(1.0, max(0.0, curNum.doubleValue + delta))
                    if AXUIElementSetAttributeValue(bar, kAXValueAttribute as CFString, NSNumber(value: next)) == .success {
                        return true
                    }
                }
            }
            cur = AXHelpers.attr(node, kAXParentAttribute).map { $0 as! AXUIElement }
            depth += 1
        }
        return scrollByVisible(container: scrollContainer ?? el, direction: scrollDir, steps: steps)
    }

    /// Fallback for web content (e.g. Safari) whose scroll area exposes neither page-scroll actions
    /// nor a settable scrollbar AXValue: find the nearest off-screen descendant in `direction` and
    /// perform `AXScrollToVisible` on it, re-querying per step as layout shifts.
    private static func scrollByVisible(container: AXUIElement, direction: ScrollDirection, steps: Int) -> Bool {
        guard let rect = AXHelpers.frame(container), rect.width > 0, rect.height > 0 else { return false }
        let viewport = ScrollRect(minX: Double(rect.minX), minY: Double(rect.minY), maxX: Double(rect.maxX), maxY: Double(rect.maxY))
        var scrolled = false
        for step in 0..<steps {
            guard let target = findOffscreenDescendant(in: container, viewport: viewport, direction: direction) else { break }
            guard AXUIElementPerformAction(target, "AXScrollToVisible" as CFString) == .success else { break }
            scrolled = true
            if step + 1 < steps { usleep(40_000) }
        }
        return scrolled
    }

    private static func findOffscreenDescendant(in container: AXUIElement, viewport: ScrollRect, direction: ScrollDirection) -> AXUIElement? {
        var queue: [(AXUIElement, Int)] = AXHelpers.children(container).map { ($0, 1) }
        var visited = 0
        var elements: [AXUIElement] = []
        var rects: [ScrollRect] = []
        while !queue.isEmpty && visited < 400 {
            let (node, d) = queue.removeFirst()
            visited += 1
            if let r = AXHelpers.frame(node), r.width > 0, r.height > 0,
               AXHelpers.actions(node).contains("AXScrollToVisible") {
                elements.append(node)
                rects.append(ScrollRect(minX: Double(r.minX), minY: Double(r.minY), maxX: Double(r.maxX), maxY: Double(r.maxY)))
            }
            if d < 16 {
                for c in AXHelpers.children(node) { queue.append((c, d + 1)) }
            }
        }
        guard let idx = ScrollPick.nextOffscreen(viewport: viewport, candidates: rects, direction: direction) else { return nil }
        return elements[idx]
    }

    /// Global screen point centre of a cached element index.
    static func centre(pid: pid_t, index: Int, store: AXStore) throws -> ElementPoint {
        guard AXIsProcessTrusted() else {
            throw NativeError.permission("accessibility")
        }
        guard let el = store.element(pid: pid, index: index) else {
            throw NativeError.notFound("element index \(index) not in last ax snapshot")
        }
        guard let rect = AXHelpers.frame(el) else {
            throw NativeError.notFound("element \(index) has no position/size")
        }
        let label = labelOf(el)
        return ElementPoint(x: Double(rect.midX), y: Double(rect.midY), label: label)
    }

    /// Global screen point centre matching `want = { id?, text? }`.
    static func centre(pid: pid_t, wantID: String?, wantText: String?, store: AXStore) throws -> ElementPoint {
        guard AXIsProcessTrusted() else {
            throw NativeError.permission("accessibility")
        }
        let cached = store.allElements(pid: pid)
        if !cached.isEmpty, let found = matchIn(elements: Array(cached.values), wantID: wantID, wantText: wantText) { return found }
        guard let win = AXHelpers.mainWindowElement(pid: pid), !MediaWindow.isMedia(win) else { throw NativeError.notFound("no accessible window (a media window's contents are not read)") }
        var queue: [(AXUIElement, Int)] = [(win, 0)], visited = 0
        var best: (Int, ElementPoint)?
        while !queue.isEmpty && visited < 600 {
            let (el, d) = queue.removeFirst(); visited += 1
            if let (score, pt) = scoreElement(el, wantID: wantID, wantText: wantText) {
                if best == nil || score > best!.0 { best = (score, pt) }
                if score == 3 { break }
            }
            if d < 14 { for c in AXHelpers.children(el) { queue.append((c, d + 1)) } }
        }
        guard let hit = best?.1 else { throw NativeError.notFound("element not found") }
        return hit
    }

    private static func matchIn(elements: [AXUIElement], wantID: String?, wantText: String?) -> ElementPoint? {
        var best: (Int, ElementPoint)?
        for el in elements {
            if let (score, pt) = scoreElement(el, wantID: wantID, wantText: wantText) {
                if best == nil || score > best!.0 { best = (score, pt) }
                if score == 3 { break }
            }
        }
        return best?.1
    }

    private static func scoreElement(_ el: AXUIElement, wantID: String?, wantText: String?) -> (Int, ElementPoint)? {
        let id = AXHelpers.str(el, kAXIdentifierAttribute)
        let desc = AXHelpers.str(el, kAXDescriptionAttribute)
        let title = AXHelpers.str(el, kAXTitleAttribute)
        let score: Int
        if let wantID, !wantID.isEmpty, id == wantID {
            score = 3
        } else if let wantText, !wantText.isEmpty, (desc == wantText || title == wantText) {
            score = 2
        } else if let wantText, !wantText.isEmpty, desc.hasPrefix(wantText) || title.hasPrefix(wantText) {
            // A label that carries a value after a fixed key ("totalProgress|00:02:17:01").
            score = 1
        } else {
            return nil
        }
        guard let rect = AXHelpers.frame(el) else { return nil }
        return (score, ElementPoint(x: Double(rect.midX), y: Double(rect.midY), label: labelOf(el)))
    }

    private static func labelOf(_ el: AXUIElement) -> String {
        let desc = AXHelpers.str(el, kAXDescriptionAttribute)
        if !desc.isEmpty { return desc }
        let title = AXHelpers.str(el, kAXTitleAttribute)
        if !title.isEmpty { return title }
        return AXHelpers.str(el, kAXIdentifierAttribute)
    }
}
