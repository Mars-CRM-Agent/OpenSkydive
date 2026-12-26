import CoreGraphics

/// Tells a Stage Manager strip thumbnail from a window that really is small.
public enum StripFrame {
    /// No strip thumbnail is larger than this on either side; larger windows are never looked up.
    public static let maxThumbnail: CGFloat = 320

    public static func mayBeThumbnail(_ listed: CGRect) -> Bool {
        listed.width <= maxThumbnail && listed.height <= maxThumbnail
    }

    /// `own` (the frame the app reports for the window) when `listed` is a shrunken picture of it,
    /// else `listed`: a small window reports the same size in both.
    public static func real(listed: CGRect, own: CGRect?) -> CGRect {
        guard let own, mayBeThumbnail(listed), listed.width < own.width * 0.75, listed.height < own.height * 0.75 else { return listed }
        return own
    }
}
