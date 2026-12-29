import CoreGraphics
import Foundation
import ScreenCaptureKit

/// One picture of a whole display for a task the user speaks (src/apps/screen-picture.js). It is taken, blacked out
/// and encoded in memory: nothing is written to disk, and the picture without its black parts never leaves this process.
enum DisplayCapture {
    struct Shot { let base64: String; let width: Int; let height: Int }

    /// The helper op: {display: [x, y, width, height], black: [[...]], max_width, quality} -> {jpeg, width, height}.
    static func reply(_ req: [String: Any]) async throws -> [String: Any] {
        let rects = ([req["display"] ?? []] + ((req["black"] as? [Any]) ?? [])).map { ($0 as? [NSNumber])?.map(\.doubleValue) ?? [] }
        guard rects.allSatisfy({ $0.count == 4 }) else { throw NativeError.invalidArgs("display and black take [x, y, width, height]") }
        let frames = rects.map { CGRect(x: $0[0], y: $0[1], width: $0[2], height: $0[3]) }
        let shot = try await capture(display: frames[0], maxWidth: (req["max_width"] as? NSNumber)?.intValue ?? 1280, black: Array(frames.dropFirst()), quality: (req["quality"] as? NSNumber)?.doubleValue ?? 0.7)
        return ["jpeg": shot.base64, "width": shot.width, "height": shot.height]
    }

    /// `display`: the display's frame in global points (top-left origin). `black`: areas to paint over, in the same space.
    static func capture(display: CGRect, maxWidth: Int, black: [CGRect], quality: Double) async throws -> Shot {
        guard CGPreflightScreenCaptureAccess() else { throw NativeError.permission("screen-recording") }
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        guard let d = content.displays.first(where: { abs($0.frame.minX - display.minX) < 1 && abs($0.frame.minY - display.minY) < 1 && abs($0.frame.width - display.width) < 1 && abs($0.frame.height - display.height) < 1 }) else {
            throw NativeError.failed("no display at that place")
        }
        let scale = min(1, Double(maxWidth) / d.frame.width)
        let config = SCStreamConfiguration()
        config.width = max(1, Int((d.frame.width * scale).rounded()))
        config.height = max(1, Int((d.frame.height * scale).rounded()))
        config.showsCursor = false
        config.capturesAudio = false
        let image = try await SCScreenshotManager.captureImage(contentFilter: SCContentFilter(display: d, excludingWindows: []), configuration: config)
        let out = black.isEmpty ? image : try paint(image, black: black, display: d.frame)
        return Shot(base64: try FrameCapture.encodeJPEG(out, quality: quality).base64EncodedString(), width: out.width, height: out.height)
    }

    /// The areas in black, one pixel wider on each side: scaling mixes neighbouring pixels.
    static func paint(_ image: CGImage, black: [CGRect], display: CGRect) throws -> CGImage {
        let w = image.width, h = image.height, kx = Double(w) / display.width, ky = Double(h) / display.height
        guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else {
            throw NativeError.failed("the picture could not be painted")
        }
        ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
        ctx.setFillColor(CGColor(red: 0, green: 0, blue: 0, alpha: 1))
        for r in black {
            let x0 = ((r.minX - display.minX) * kx).rounded(.down) - 1, x1 = ((r.maxX - display.minX) * kx).rounded(.up) + 1
            let y0 = ((r.minY - display.minY) * ky).rounded(.down) - 1, y1 = ((r.maxY - display.minY) * ky).rounded(.up) + 1
            ctx.fill(CGRect(x: x0, y: Double(h) - y1, width: x1 - x0, height: y1 - y0))
        }
        guard let out = ctx.makeImage() else { throw NativeError.failed("the picture could not be painted") }
        return out
    }
}
