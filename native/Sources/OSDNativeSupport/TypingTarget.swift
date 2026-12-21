import Foundation

/// Which text field typed text goes into. Before 2026-12-21, when an app's focused element was not
/// a text field, the helper searched the window and typed into the first multi-line editor it met.
/// In a chat app that is the message box of whatever chat is open: a contact name meant for the
/// search box landed in another person's chat, one Return away from being sent to them. Now text
/// goes only where the user or the plan put it: the field the last click in the app landed on, the
/// focused field, the window's only field, or, as keys and into no field, the element the last
/// click landed in when that element now holds the keyboard focus (a spreadsheet's grid after a
/// click on a cell: Numbers keeps its focus on the sheet's scroll area, and its window has several
/// text fields, so the text was refused there on 2026-12-21). With several fields and none of
/// those, nothing is typed and the caller is told to click the field it means.
public enum TypingTarget {
    public enum Source: String { case clicked, focused, only, clickedFocus = "clicked_focus" }

    /// The source to type into, or nil when the target cannot be told apart (refuse).
    /// - clicked: the last click in the app landed on a text field that is still in the window.
    /// - focused: the app reports a focused text field (its own, or its web area's).
    /// - fields: how many text fields the window holds when neither is known.
    /// - clickedFocus: the last click landed inside the element that holds the keyboard focus now,
    ///   which is not a text field (a grid or canvas): keys go to it, no field is written.
    public static func pick(clicked: Bool, focused: Bool, fields: Int, clickedFocus: Bool = false) -> Source? {
        if clicked { return .clicked }
        if focused { return .focused }
        if clickedFocus { return .clickedFocus }
        return fields == 1 ? .only : nil
    }

    /// True when typing must be refused: several fields and no click or focus to choose one. With no
    /// field at all (Calculator) keys still go to the app, as before.
    public static func ambiguous(clicked: Bool, focused: Bool, fields: Int, clickedFocus: Bool = false) -> Bool {
        pick(clicked: clicked, focused: focused, fields: fields, clickedFocus: clickedFocus) == nil && fields > 1
    }

    /// Roles whose focus a click can hand to keys: the focused element must be the clicked element
    /// or one of its first ancestors, and never the window, a split view or web content (a web
    /// page's keys go to its own focused node, which may be a chat box).
    static let neverClickedFocus: Set<String> = ["AXWindow", "AXApplication", "AXSplitGroup", "AXWebArea", "AXSheet"]

    /// Whether `focusedRole`, at `depth` levels above the element the last click hit (0: the hit
    /// element itself), counts as the place that click put the keyboard focus.
    public static func clickPutFocus(focusedRole: String, depth: Int) -> Bool {
        depth >= 0 && depth <= maxClickDepth && !focusedRole.isEmpty && !neverClickedFocus.contains(focusedRole)
    }

    /// How many ancestors of the clicked element are compared with the focused element.
    public static let maxClickDepth = 4

    /// How many line breaks end `text` when it also has something before them, else nil. A text area
    /// gets such text without them, and each one as a Return key after it (TextInput.type).
    public static func trailingBreaks(_ text: String) -> Int? {
        let n = text.reversed().prefix { $0.isNewline }.count
        return n > 0 && n < text.count ? n : nil
    }

    /// The refusal for `app` when `pick` found no target among `fields` text fields.
    public static func refusal(app: String, fields: Int, focusedRole: String) -> String {
        let on = focusedRole.isEmpty ? "on no element" : "on \(readable(focusedRole)), not a text field"
        return "nothing was typed: \(app)'s keyboard focus is \(on), and its window has \(fields) text fields, "
            + "so the text could land in the wrong one (in a chat app, another person's chat). Click the field you mean first "
            + "(the search box, or the message box of the right chat), then type. Do not repeat this call unchanged."
    }

    static func readable(_ role: String) -> String {
        let bare = role.hasPrefix("AX") ? String(role.dropFirst(2)) : role
        return "a \(bare.lowercased())"
    }
}
