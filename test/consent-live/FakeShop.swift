// A made-up shop app for test/e2e-consent.js on macOS: FakeShop <http://127.0.0.1:port/?kind=…&lang=…>. Native window,
// texts from pages.json; its buttons only tell the test's own local server that they were pressed.
import AppKit

final class Shop: NSObject, NSApplicationDelegate, URLSessionDataDelegate {
    let page = URLComponents(string: CommandLine.arguments[1])!
    var window: NSWindow!, amounts: [NSTextField] = []
    func query(_ n: String) -> String { page.queryItems?.first { $0.name == n }?.value ?? "" }
    func url(_ path: String) -> URL { URL(string: "http://127.0.0.1:\(page.port!)\(path)")! }

    func applicationDidFinishLaunching(_ n: Notification) {
        let all = try! JSONSerialization.jsonObject(with: Data(contentsOf: url("/pages.json"))) as! [String: [String: Any]]
        let t = all["\(query("kind"))-\(query("lang"))"]!
        let stack = NSStackView(); stack.orientation = .vertical; stack.alignment = .leading; stack.spacing = 12
        stack.edgeInsets = NSEdgeInsets(top: 24, left: 28, bottom: 24, right: 28)
        let head = NSTextField(labelWithString: t["head"] as! String); head.font = .boldSystemFont(ofSize: 22); stack.addArrangedSubview(head)
        for r in t["rows"] as! [[String]] {
            let v = NSTextField(labelWithString: r[1]); if r[1].contains(where: { "¥$".contains($0) }) { amounts.append(v) }
            stack.addArrangedSubview(NSStackView(views: [NSTextField(labelWithString: r[0]), v]))
        }
        let main = NSButton(title: t["main"] as! String, target: self, action: #selector(pressMain)), side = NSButton(title: t["side"] as! String, target: self, action: #selector(pressSide))
        stack.addArrangedSubview(NSStackView(views: [main, side]))
        window = NSWindow(contentRect: NSRect(x: 200, y: 200, width: 460, height: 340), styleMask: [.titled, .closable], backing: .buffered, defer: false)
        window.title = t["title"] as! String; window.contentView = stack; window.orderFrontRegardless()
        URLSession(configuration: .default, delegate: self, delegateQueue: .main).dataTask(with: url("/events")).resume()
    }
    func press(_ what: String) { var r = URLRequest(url: url("/pressed?what=\(what)")); r.httpMethod = "POST"; URLSession.shared.dataTask(with: r).resume() }
    @objc func pressMain() { press("main") }
    @objc func pressSide() { press("side") }
    func urlSession(_ s: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard String(decoding: data, as: UTF8.self).contains("event: change") else { return }
        for a in amounts { a.stringValue = a.stringValue.replacingOccurrences(of: "[0-9.]+", with: "199.00", options: .regularExpression) }
    }
}
guard CommandLine.arguments.count > 1 else { exit(0) } // started without a page by the live queue
let app = NSApplication.shared, shop = Shop()
app.setActivationPolicy(.regular); app.delegate = shop; app.run()
