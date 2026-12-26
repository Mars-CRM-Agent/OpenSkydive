// A plain coloured window for live tests: window <title> <RRGGBB> <x> <y> <width> <height> <still|move> <words>.
// The window's program is the file's own name. Never takes the focus; ends with the process that started it.
import AppKit
let a = CommandLine.arguments, n = a[3...6].map { CGFloat(Double($0)!) }, rgb = Int(a[2], radix: 16)!
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let top = NSScreen.screens[0].frame.height
let w = NSWindow(contentRect: .zero, styleMask: [.titled], backing: .buffered, defer: false)
w.title = a[1]
w.backgroundColor = NSColor(srgbRed: CGFloat(rgb >> 16 & 255) / 255, green: CGFloat(rgb >> 8 & 255) / 255, blue: CGFloat(rgb & 255) / 255, alpha: 1)
w.setFrame(NSRect(x: n[0], y: top - n[1] - n[3], width: n[2], height: n[3]), display: true)
let label = NSTextField(labelWithString: a[8])
label.font = .boldSystemFont(ofSize: 30); label.textColor = .white; label.frame = NSRect(x: 20, y: n[3] / 2 - 30, width: n[2] - 40, height: 44)
w.contentView!.addSubview(label)
w.orderFrontRegardless()
var step = 0
Timer.scheduledTimer(withTimeInterval: 0.03, repeats: true) { _ in
  if getppid() == 1 { exit(0) }
  guard a[7] == "move" else { return }
  step += 1
  w.setFrameOrigin(NSPoint(x: n[0] + CGFloat(step * 9 % 450), y: w.frame.origin.y))
}
app.run()
