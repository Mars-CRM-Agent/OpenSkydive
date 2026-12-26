// Scripted opens and closes of the idle bar for captures (`--show hud-flow`).
import AppKit

extension HUDController {
    /// The bar flies up out of the Dock tile at 1 s and back into it at 4 s, then opens in place (as the shortcut
    /// opens it) at 6 s and closes at 9 s. Never takes the keyboard.
    func previewOpenClose() {
        let tile = PanelFlight.dockTileCentre() ?? NSPoint(x: NSScreen.main?.frame.midX ?? 640, y: 0)
        let steps: [(Double, () -> Void)] = [
            (1, { [weak self] in self?.show(takeKey: false, from: tile) }),
            (4, { [weak self] in self?.hide() }),
            (6, { [weak self] in self?.show(takeKey: false) }),
            (9, { [weak self] in self?.hide() }),
        ]
        for (delay, step) in steps { DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: step) }
    }
}
