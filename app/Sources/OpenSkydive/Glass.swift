// Glass surfaces: Liquid Glass on macOS 26 and later, a translucent material before that.
import SwiftUI

extension View {
    /// `edge` is how far the hairline shows: 0 while this shape lies under another one it is merged with.
    @ViewBuilder
    func glass<S: InsettableShape>(in shape: S, tint: Color? = nil, edge: Double = 1) -> some View {
        if #available(macOS 26.0, *) {
            // Part of the glass's content: an overlay outside it sinks under the glass in a GlassEffectContainer.
            self.overlay(GlassEdge(shape: shape).padding(-GlassEdge<S>.outset).opacity(edge))
                .glassEffect(tint.map { Glass.regular.tint($0) } ?? .regular, in: shape)
        } else {
            self.background(.ultraThinMaterial, in: shape)
                .overlay(GlassEdge(shape: shape).opacity(edge))
        }
    }

    /// The command bar's one surface: dark grey liquid glass with light content, whatever the system appearance.
    func darkGlass<S: InsettableShape>(in shape: S, edge: Double = 1) -> some View {
        self.glass(in: shape, tint: Color(white: 0.16, opacity: 0.78), edge: edge)
            .environment(\.colorScheme, .dark)
    }
}

/// The one hairline of every glass shape, as on the web glass: it covers the dark outline the system draws on the
/// glass. Dark: a white line, brightest on the top edge and faint down the sides (Windows: GlassBrushes.DarkRimStops).
/// Light: an even fine grey line with a white highlight along the top.
private struct GlassEdge<S: InsettableShape>: View {
    let shape: S
    /// The system's dark outline lies this far outside the shape.
    static var outset: CGFloat { 0.5 }
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        ZStack {
            if scheme == .dark {
                shape.strokeBorder(LinearGradient(stops: [
                    .init(color: .white.opacity(0.50), location: 0),
                    .init(color: Color(white: 0.82).opacity(0.27), location: 0.14),
                    .init(color: Color(white: 0.65).opacity(0.14), location: 0.35),
                    .init(color: Color(white: 0.65).opacity(0.14), location: 0.65),
                    .init(color: .white.opacity(0.31), location: 1),
                ], startPoint: .top, endPoint: .bottom), lineWidth: 0.75)
            } else {
                shape.strokeBorder(Color.black.opacity(0.095), lineWidth: 0.5)
                shape.strokeBorder(LinearGradient(colors: [.white.opacity(0.68), .clear, .white.opacity(0.25)],
                                                  startPoint: .top, endPoint: .bottom), lineWidth: 0.75)
            }
        }
        .allowsHitTesting(false)
    }
}

/// The app icon as a SwiftUI image: the bundled design/ icon, or the drawn fallback outside a bundle.
struct BrandBadge: View {
    var size: CGFloat = 22
    private var icon: NSImage {
        Bundle.main.url(forResource: "AppIcon", withExtension: "icns") != nil ? NSApp.applicationIconImage : BrandMark.appIcon(size: size * 2)
    }
    var body: some View {
        Image(nsImage: icon)
            .resizable()
            .frame(width: size, height: size)
    }
}

/// The app's tile as it names itself (Settings sidebar, What's New): white by day and black at night, as the
/// Dock draws the bundle icon, edge to edge so it lines up with the icons beside it. The tiles are
/// design/icon/OpenSkydive-tile-{light,dark}.png; a bundle without them shows the bundle icon.
struct AppIconTile: View {
    var size: CGFloat
    @Environment(\.colorScheme) private var scheme

    private static func image(_ name: String) -> NSImage? {
        Bundle.main.url(forResource: name, withExtension: "png").flatMap(NSImage.init(contentsOf:))
    }
    private static let light = image("AppTile-light")
    private static let dark = image("AppTile-dark") ?? light
    /// Captured at first use: DockTile swaps NSApp.applicationIconImage while the bar is open.
    private static let fallback = Bundle.main.bundleIdentifier == nil ? BrandMark.appIcon(size: 128) : NSApp.applicationIconImage!

    var body: some View {
        Image(nsImage: (scheme == .dark ? Self.dark : Self.light) ?? Self.fallback)
            .resizable()
            .interpolation(.high)
            .frame(width: size, height: size)
    }
}
