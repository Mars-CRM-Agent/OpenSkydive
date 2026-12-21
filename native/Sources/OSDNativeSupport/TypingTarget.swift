import Foundation

/// Which text field typed text goes into. Before 2026-12-21, when an app's focused element was not
/// a text field, the helper searched the window and typed into the first multi-line editor it met.
/// In a chat app that is the message box of whatever chat is open: a contact name meant for the
/// search box landed in another person's chat, one Return away from being sent to them. Now text
/// goes only where the user or the plan put it: the field the last click in the app landed on, the
/// focused field, or the window's only field. With several fields and none of those, nothing is
/// typed and the caller is told to click the field it means.
public enum TypingTarget {
    public enum Source: String { case clicked, focused, only }

    /// The source to type into, or nil when the target cannot be told apart (refuse).
    /// - clicked: the last click in the app landed on a text field that is still in the window.
    /// - focused: the app reports a focused text field (its own, or its web area's).
    /// - fields: how many text fields the window holds when neither is known.
    public static func pick(clicked: Bool, focused: Bool, fields: Int) -> Source? {
        if clicked { return .clicked }
        if focused { return .focused }
        return fields == 1 ? .only : nil
    }

    /// True when typing must be refused: several fields and no click or focus to choose one. With no
    /// field at all (Calculator) keys still go to the app, as before.
    public static func ambiguous(clicked: Bool, focused: Bool, fields: Int) -> Bool {
        pick(clicked: clicked, focused: focused, fields: fields) == nil && fields > 1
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
