// `--show listening-flow`: a scripted take for recordings of the listening glow and the band behind its words.
import AppKit

extension HUDModel {
    /// The bar opens idle, starts listening at 1.5 s (the prompt and the language), the words arrive in four
    /// partials from 3.5 s while the voice is loud, clear at 8 s while it keeps listening, and listening ends at 10 s.
    /// The same timeline as the Windows bar's `--show listening-flow`.
    func startListeningFlow() {
        let words = String(ui: "Open Calculator and add 12 and 44").split(separator: " ")
        let loud: [CGFloat] = [0.45, 0.9, 0.7, 1.0, 0.85], quiet: [CGFloat] = [0.2, 0.3, 0.25, 0.35, 0.2]
        var steps: [(Double, () -> Void)] = [(1.5, { self.isListening = true; self.text = ""; self.levels = quiet })]
        for i in 0..<4 {
            let n = max(1, words.count * (i + 1) / 4)
            steps.append((3.5 + 0.5 * Double(i), { self.text = words.prefix(n).joined(separator: " "); self.levels = loud }))
        }
        steps.append((8, { self.text = ""; self.levels = quiet }))
        steps.append((10, { self.isListening = false; self.levels = Array(repeating: 0.12, count: 5) }))
        for (at, step) in steps { DispatchQueue.main.asyncAfter(deadline: .now() + at, execute: step) }
    }
}
