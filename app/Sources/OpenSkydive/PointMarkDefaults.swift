import Foundation

/// Point shots are off by default since 2026-12-24: marks appeared on every click while listening. An older version
/// stored the switches only when the user flipped them, but a stored true cannot be told from the old default, so
/// both are turned off once (pointMarkDefaults 0 -> 1); a switch the user turns on after that stays on.
enum PointMarkDefaults {
    static let version = 1

    /// Returns true when it turned the switches off.
    @discardableResult
    static func migrate(_ d: UserDefaults) -> Bool {
        guard d.integer(forKey: "pointMarkDefaults") < version else { return false }
        d.set(false, forKey: "pointShots")
        d.set(false, forKey: "pointClickMarks")
        d.set(version, forKey: "pointMarkDefaults")
        return true
    }
}
