// What an agent cursor's panel draws (AgentCursor): the agent's pointer and name tag, or while it leaves the running
// badge the badge's own pointer in the agent's colour.
import SwiftUI

enum CursorPresence {
    case hidden
    case visible
    case disappearing
}

final class AgentCursorState: ObservableObject {
    @Published var agent: String
    /// Multi-colour fill (the rainbow tint); nil fills with `accent`.
    var fill: AnyShapeStyle?
    @Published var presence: CursorPresence = .hidden
    /// The running badge's scale while the cursor is on its way from it; nil once it is the agent's own.
    @Published var launchScale: CGFloat?
    let accent: Color
    let phaseSeed: Double

    init(agent: String, accent: Color, phaseSeed: Double) {
        self.agent = agent
        self.accent = accent
        self.phaseSeed = phaseSeed
    }
}

struct AgentCursorView: View {
    @ObservedObject var state: AgentCursorState
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private static let panelTipAnchor = UnitPoint(x: AgentCursor.tipOffset.x / AgentCursor.size.width,
                                                  y: AgentCursor.tipOffset.y / AgentCursor.size.height)

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 60, paused: reduceMotion || state.presence == .hidden)) { ctx in
            let active = !reduceMotion && state.presence != .hidden
            let t = ctx.date.timeIntervalSinceReferenceDate + state.phaseSeed
            let pointerTilt: Double = active ? (sin(t * 2.8) * 3.8 + sin(t * 5.9 + 1.1) * 1.2) : 0
            let glowPulse: Double = active ? (0.90 + 0.14 * sin(t * 2.6)) : 1.0

            Group {
                if let scale = state.launchScale {
                    LaunchGlyph(fill: state.fill ?? AnyShapeStyle(state.accent), scale: scale)
                } else {
                    AgentCursorGlyph(agent: state.agent, accent: state.accent, fill: state.fill, glowIntensity: glowPulse, pointerTilt: pointerTilt)
                }
            }
            .frame(width: AgentCursor.glyphSize.width, height: AgentCursor.glyphSize.height, alignment: .topLeading)
        }
        .padding(AgentCursor.pad)
        .frame(width: AgentCursor.size.width, height: AgentCursor.size.height, alignment: .topLeading)
        .scaleEffect(presenceScale, anchor: Self.panelTipAnchor)
        .offset(y: presenceOffsetY)
        .blur(radius: presenceBlur)
        .opacity(presenceOpacity)
        .animation(presenceAnimation, value: state.presence)
    }

    private var presenceOpacity: Double {
        state.presence == .visible ? 1 : 0
    }

    private var presenceBlur: CGFloat {
        switch state.presence {
        case .hidden: 9
        case .visible: 0
        case .disappearing: 12
        }
    }

    private var presenceScale: CGFloat {
        guard !reduceMotion else { return 1 }
        return switch state.presence {
        case .hidden: 0.72
        case .visible: 1.0
        case .disappearing: 0.86
        }
    }

    private var presenceOffsetY: CGFloat {
        guard !reduceMotion else { return 0 }
        return switch state.presence {
        case .hidden: 4
        case .visible: 0
        case .disappearing: -3
        }
    }

    private var presenceAnimation: Animation {
        switch state.presence {
        case .visible: .spring(response: 0.34, dampingFraction: 0.78)
        case .disappearing: .easeInOut(duration: AgentCursor.disappearDuration)
        case .hidden: .linear(duration: 0.01)
        }
    }
}

/// The badge's pointer (MarkPointer) at the badge's size, its tip where the agent's pointer has its own (9, 9).
private struct LaunchGlyph: View {
    let fill: AnyShapeStyle
    let scale: CGFloat

    var body: some View {
        let box = MarkPointer.bounds
        MarkPointer().fill(fill)
            .background(MarkPointer().stroke(Color.black.opacity(0.34), lineWidth: 1.6))
            .overlay(MarkPointer().stroke(Color.white.opacity(0.73), lineWidth: 0.75))
            .frame(width: box.width * scale, height: box.height * scale)
            .offset(x: 9 + (box.minX - MarkPointer.tip) * scale, y: 9 + (box.minY - MarkPointer.tip) * scale)
    }
}
