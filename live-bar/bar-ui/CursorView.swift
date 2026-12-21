import AppKit
import Carbon
import Foundation

final class CursorOverlayView: NSView {
    var cursorLocalPoint: CGPoint?
    var cursorAlpha: CGFloat = 0
    var badgeText: String = ""
    var actionColor: NSColor = NSColor(calibratedRed: 0.14, green: 0.62, blue: 1.0, alpha: 1.0)
    var rippleLocalPoint: CGPoint?
    var rippleProgress: CGFloat = 1.0

    override var isOpaque: Bool { false }

    override func draw(_ dirtyRect: NSRect) {
        guard cursorAlpha > 0.01 else { return }
        NSGraphicsContext.saveGraphicsState()

        // 1. Expanding click/action ripple ring
        if let rp = rippleLocalPoint, rippleProgress < 1.0 {
            let radius = 10 + 36 * rippleProgress
            let alpha = (1.0 - rippleProgress) * 0.80 * cursorAlpha
            let ringRect = NSRect(x: rp.x - radius, y: rp.y - radius, width: radius * 2, height: radius * 2)
            let ringPath = NSBezierPath(ovalIn: ringRect)
            ringPath.lineWidth = 3.0 * (1.0 - 0.55 * rippleProgress)
            actionColor.withAlphaComponent(alpha).setStroke()
            ringPath.stroke()

            let fillRadius = 6 + 10 * rippleProgress
            let fillRect = NSRect(x: rp.x - fillRadius, y: rp.y - fillRadius, width: fillRadius * 2, height: fillRadius * 2)
            actionColor.withAlphaComponent((1.0 - rippleProgress) * 0.25 * cursorAlpha).setFill()
            NSBezierPath(ovalIn: fillRect).fill()
        }

        // 2. Crisp glowing pointer arrow (tip at cursorLocalPoint)
        if let p = cursorLocalPoint {
            let arrow = NSBezierPath()
            arrow.move(to: p)
            arrow.line(to: NSPoint(x: p.x + 2.5, y: p.y - 22))
            arrow.line(to: NSPoint(x: p.x + 8.5, y: p.y - 16.5))
            arrow.line(to: NSPoint(x: p.x + 14.5, y: p.y - 25.5))
            arrow.line(to: NSPoint(x: p.x + 18.0, y: p.y - 23.0))
            arrow.line(to: NSPoint(x: p.x + 12.0, y: p.y - 14.2))
            arrow.line(to: NSPoint(x: p.x + 19.5, y: p.y - 13.0))
            arrow.close()

            let shadow = NSShadow()
            shadow.shadowColor = NSColor.black.withAlphaComponent(0.55 * cursorAlpha)
            shadow.shadowOffset = NSSize(width: 0, height: -2)
            shadow.shadowBlurRadius = 6
            shadow.set()

            actionColor.withAlphaComponent(cursorAlpha).setFill()
            arrow.fill()

            NSColor.white.withAlphaComponent(0.95 * cursorAlpha).setStroke()
            arrow.lineWidth = 1.8
            arrow.lineJoinStyle = .round
            arrow.stroke()

            // Clear shadow before drawing pill badge
            let noShadow = NSShadow()
            noShadow.set()

            if !badgeText.isEmpty {
                let attrs: [NSAttributedString.Key: Any] = [
                    .font: NSFont.systemFont(ofSize: 12, weight: .semibold),
                    .foregroundColor: NSColor.white.withAlphaComponent(cursorAlpha),
                ]
                let nsStr = badgeText as NSString
                let sz = nsStr.size(withAttributes: attrs)
                let padX: CGFloat = 9
                let padY: CGFloat = 4
                let pillW = sz.width + padX * 2
                let pillH = sz.height + padY * 2
                var bx = p.x + 20
                var by = p.y - 34 - pillH * 0.25
                if bx + pillW > bounds.width - 8 { bx = p.x - pillW - 10 }
                if by < 8 { by = p.y + 8 }
                let pillRect = NSRect(x: bx, y: by, width: pillW, height: pillH)
                let pill = NSBezierPath(roundedRect: pillRect, xRadius: pillH / 2, yRadius: pillH / 2)

                let pillShadow = NSShadow()
                pillShadow.shadowColor = NSColor.black.withAlphaComponent(0.45 * cursorAlpha)
                pillShadow.shadowBlurRadius = 6
                pillShadow.shadowOffset = NSSize(width: 0, height: -1)
                pillShadow.set()

                NSColor(calibratedRed: 0.08, green: 0.11, blue: 0.16, alpha: 0.88 * cursorAlpha).setFill()
                pill.fill()
                noShadow.set()
                actionColor.withAlphaComponent(0.90 * cursorAlpha).setStroke()
                pill.lineWidth = 1.4
                pill.stroke()
                nsStr.draw(at: NSPoint(x: bx + padX, y: by + padY), withAttributes: attrs)
            }
        }

        NSGraphicsContext.restoreGraphicsState()
    }
}

final class CursorOverlayWindow: NSWindow {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}
