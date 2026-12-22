import AppKit
import ApplicationServices
import OSDNativeSupport

/// The text field the last click in each app landed on (nil when it landed on anything else). A
/// background click on a search box does not always move the app's own focus (Electron chat apps
/// keep it in the open chat's message box), so text typed after it goes to the clicked field.
/// Also the element the last click hit and its first ancestors (TypingTarget.clickedFocus): a click
/// on a spreadsheet cell leaves the keyboard focus on the sheet, not on a text field.
enum ClickedField {
    private static let lock = NSLock()
    private static var byPID: [pid_t: AXUIElement] = [:]
    private static var hits: [pid_t: (chain: [AXUIElement], at: Date)] = [:]
    /// A click older than this no longer says where keys go.
    static let hitMaxAge: TimeInterval = 120

    static func set(pid: pid_t, _ el: AXUIElement?) { lock.withLock { byPID[pid] = el } }
    static func get(pid: pid_t) -> AXUIElement? { lock.withLock { byPID[pid] } }

    /// Records the element a click hit (nil: unknown) with its first ancestors, before the click.
    static func setHit(pid: pid_t, _ el: AXUIElement?) {
        var chain: [AXUIElement] = []
        var cur = el
        while let e = cur, chain.count <= TypingTarget.maxClickDepth {
            chain.append(e)
            cur = AXHelpers.attr(e, kAXParentAttribute).flatMap { CFGetTypeID($0) == AXUIElementGetTypeID() ? ($0 as! AXUIElement) : nil }
        }
        lock.withLock { hits[pid] = chain.isEmpty ? nil : (chain, Date()) }
    }

    /// How many levels above the last click's hit element `focus` sits (0: the element itself), or nil.
    static func depth(pid: pid_t, of focus: AXUIElement) -> Int? {
        guard let h = lock.withLock({ hits[pid] }), Date().timeIntervalSince(h.at) <= hitMaxAge else { return nil }
        return h.chain.firstIndex { CFEqual($0, focus) }
    }

    static func hit(pid: pid_t, at global: CGPoint) -> AXUIElement? {
        var hit: AXUIElement?
        guard AXUIElementCopyElementAtPosition(AXUIElementCreateApplication(pid), Float(global.x), Float(global.y), &hit) == .success else { return nil }
        return hit
    }

    /// The text field at `global` (screen points) in the app, or nil: the hit element or one of its
    /// first parents (a web field answers the hit test with its inner text node).
    static func field(pid: pid_t, at global: CGPoint) -> AXUIElement? {
        guard var el = hit(pid: pid, at: global) else { return nil }
        for _ in 0..<4 {
            if TextInput.isEditableText(el, allowUnsettable: AppResolver.isElectron(pid: pid)) { return el }
            guard let p = AXHelpers.attr(el, kAXParentAttribute), CFGetTypeID(p) == AXUIElementGetTypeID() else { return nil }
            el = p as! AXUIElement
        }
        return nil
    }
}

extension TextInput {
    struct Target {
        var element: AXUIElement?
        var source: TypingTarget.Source?
        var fields = 0
        var focusedRole = ""
        var ambiguous = false
    }

    /// Where typed text would go in the app (TypingTarget), read without typing anything.
    static func resolveTarget(pid: pid_t, isElectron: Bool) -> Target {
        let editable = { (el: AXUIElement) in isEditableText(el, allowUnsettable: isElectron) }
        var t = Target()
        let clicked = ClickedField.get(pid: pid).flatMap { el in
            !AXHelpers.str(el, kAXRoleAttribute).isEmpty && editable(el) ? el : nil
        }
        let appFocus = focusedChild(AXUIElementCreateApplication(pid))
        t.focusedRole = appFocus.map { AXHelpers.str($0, kAXRoleAttribute) } ?? ""
        var focused = appFocus.flatMap { editable($0) ? $0 : nil }
        var fields: [AXUIElement] = []
        // Keys, into no field, when the last click landed in the element that holds the focus now
        // (a native grid or canvas). Electron is left out: its window's AX focus is not where a web
        // page sends keys.
        let clickedFocus = clicked == nil && focused == nil && !isElectron && appFocus.map { f in
            ClickedField.depth(pid: pid, of: f).map { TypingTarget.clickPutFocus(focusedRole: t.focusedRole, depth: $0) } ?? false
        } == true
        if clicked == nil && focused == nil && !clickedFocus,
           let win = AXHelpers.mainWindowElement(pid: pid), !MediaWindow.isMedia(win) {
            // A modal sheet (Save, Open, alert) blocks the document behind it: never search behind it.
            let root = ((AXHelpers.attr(win, "AXSheets") as? [AXUIElement]) ?? []).last ?? win
            focused = focusedChild(root).flatMap { editable($0) ? $0 : nil }
            if focused == nil { (focused, fields) = scan(root, isElectron: isElectron, editable: editable) }
        }
        t.fields = fields.count
        t.source = TypingTarget.pick(clicked: clicked != nil, focused: focused != nil, fields: fields.count, clickedFocus: clickedFocus)
        t.ambiguous = TypingTarget.ambiguous(clicked: clicked != nil, focused: focused != nil, fields: fields.count, clickedFocus: clickedFocus)
        switch t.source {
        case .clicked: t.element = clicked
        case .focused: t.element = focused
        case .only: t.element = fields.first
        case .clickedFocus, nil: break
        }
        return t
    }

    private static func focusedChild(_ el: AXUIElement) -> AXUIElement? {
        guard let f = AXHelpers.attr(el, kAXFocusedUIElementAttribute), CFGetTypeID(f) == AXUIElementGetTypeID() else { return nil }
        return (f as! AXUIElement)
    }

    /// A web area's focused field (the page's own focus), else every text field in the window.
    private static func scan(_ root: AXUIElement, isElectron: Bool, editable: (AXUIElement) -> Bool) -> (AXUIElement?, [AXUIElement]) {
        let maxNodes = isElectron ? 1500 : 800
        let maxDepth = isElectron ? 32 : 24
        var queue: [(AXUIElement, Int)] = [(root, 0)]
        var head = 0
        var fields: [AXUIElement] = []
        while head < queue.count && head < maxNodes {
            let (el, d) = queue[head]
            head += 1
            if AXHelpers.str(el, kAXRoleAttribute) == "AXWebArea", let f = focusedChild(el), editable(f) { return (f, []) }
            if editable(el) { fields.append(el) }
            if d < maxDepth { for c in AXHelpers.children(el) { queue.append((c, d + 1)) } }
        }
        return (nil, fields)
    }

    /// The `typetarget` reply: where text would go, for the service's chat-app check (chatguard.js).
    static func targetReply(pid: pid_t, windowTitle: String) -> [String: Any] {
        let t = resolveTarget(pid: pid, isElectron: AppResolver.isElectron(pid: pid))
        var out: [String: Any] = ["found": t.element != nil, "fields": t.fields, "focused_role": t.focusedRole, "window": windowTitle]
        // Where keys really go: the app's keyboard focus, which a Tab after a click moves away from the clicked field.
        let focusSecure = keyboardFocusIsSecure(pid: pid)
        out["focus_secure"] = focusSecure
        out["secure"] = focusSecure
        if let s = t.source { out["source"] = s.rawValue }
        if t.ambiguous {
            let name = NSRunningApplication(processIdentifier: pid)?.localizedName ?? "the app"
            out["refusal"] = TypingTarget.refusal(app: name, fields: t.fields, focusedRole: t.focusedRole)
        }
        guard let el = t.element else { return out }
        let label = [kAXDescriptionAttribute, kAXPlaceholderValueAttribute, kAXTitleAttribute, kAXHelpAttribute]
            .map { AXHelpers.str(el, $0) }.first { !$0.isEmpty } ?? ""
        out["role"] = AXHelpers.str(el, kAXRoleAttribute)
        out["label"] = label
        out["multiline"] = isMultiLine(el)
        // A password field (AXSecureTextField, also in web pages): the service never types into it (src/secrets/field.js).
        out["secure"] = AXHelpers.str(el, kAXSubroleAttribute) == "AXSecureTextField" || focusSecure
        return out
    }

    /// The app's keyboard focus (inside a web area: the page's focused element) is a password field.
    static func keyboardFocusIsSecure(pid: pid_t) -> Bool {
        guard var f = focusedChild(AXUIElementCreateApplication(pid)) else { return false }
        if AXHelpers.str(f, kAXRoleAttribute) == "AXWebArea", let inner = focusedChild(f) { f = inner }
        return AXHelpers.str(f, kAXSubroleAttribute) == "AXSecureTextField"
    }

    static func isMultiLine(_ el: AXUIElement) -> Bool {
        AXHelpers.str(el, kAXRoleAttribute) == "AXTextArea" || AXHelpers.str(el, kAXRoleDescriptionAttribute).lowercased() == "editor"
    }
}
