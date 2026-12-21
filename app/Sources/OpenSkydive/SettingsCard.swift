// Card pieces shared by Settings > Connected Agents and the model cards in Settings > Model, styled after
// the voice model cards (VoiceLocalSection): a tile, a name with an accent badge, one line on it, chips and
// the card's buttons at the bottom right. Also the initials tile for makers whose marks the app does not
// ship, and a copy button that says it copied.
import AppKit
import SwiftUI

struct SettingsCard<Icon: View, Trailing: View, Extra: View>: View {
    var icon: Icon
    var name: Text
    var highlight: Text?
    var detail: Text
    var chips: [AnyView]
    var selected = false
    @ViewBuilder var trailing: () -> Trailing
    @ViewBuilder var extra: () -> Extra

    var body: some View {
        Section {
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .top, spacing: 12) {
                    icon
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 6) {
                            name.font(.system(size: 14, weight: .semibold))
                            if let highlight {
                                highlight.font(.caption.weight(.semibold)).foregroundStyle(.white)
                                    .padding(.horizontal, 6).padding(.vertical, 1)
                                    .background(Capsule().fill(Color.accentColor))
                            }
                        }
                        detail.font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 8)
                    if selected { Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.accentColor).font(.system(size: 17)) }
                }
                HStack(alignment: .bottom, spacing: 6) {
                    WrapLayout(spacing: 6) { ForEach(chips.indices, id: \.self) { chips[$0] } }
                    Spacer(minLength: 8)
                    trailing()
                }
                extra()
            }
            .padding(.vertical, 4)
        }
        .listRowBackground(selected ? Color.accentColor.opacity(0.10) : nil)
    }
}

/// A grey capsule with a symbol and a label; `dots` adds a five-dot rating; `tint` colours the symbol.
/// Which edition a way of running the model belongs to (OnboardingEdition): Geek ones the user deploys and connects.
func editionChip(_ edition: Edition) -> AnyView {
    cardChip(edition == .geek ? "wrench.and.screwdriver" : "sparkles", Text(edition.title))
}

func cardChip(_ symbol: String, _ label: Text, dots: Int? = nil, tint: Color? = nil) -> AnyView {
    AnyView(HStack(spacing: 4) {
        Image(systemName: symbol).imageScale(.small).foregroundStyle(tint ?? .primary)
        label
        if let dots {
            HStack(spacing: 2) { ForEach(0..<5, id: \.self) { Circle().frame(width: 5, height: 5).opacity($0 < dots ? 0.9 : 0.25) } }
        }
    }
    .font(.caption)
    .padding(.horizontal, 8).padding(.vertical, 3)
    .background(Capsule().fill(Color.secondary.opacity(0.12))))
}

/// A rounded tile with one or two letters on a two-colour gradient, the size of BrandTile. Used for makers
/// whose official marks the app does not ship: it names the product without imitating its logo.
struct MonogramTile: View {
    var letters: String
    var colors: (Color, Color)
    var symbol: String? = nil

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 11, style: .continuous)
                .fill(LinearGradient(colors: [colors.0, colors.1], startPoint: .topLeading, endPoint: .bottomTrailing))
            if let symbol {
                Image(systemName: symbol).font(.system(size: 20, weight: .semibold)).foregroundStyle(.white)
            } else {
                Text(verbatim: letters).font(.system(size: letters.count > 1 ? 17 : 21, weight: .bold, design: .rounded))
                    .foregroundStyle(.white)
            }
        }
        .frame(width: 46, height: 46)
        .overlay(RoundedRectangle(cornerRadius: 11, style: .continuous).strokeBorder(Color.black.opacity(0.08)))
        .shadow(color: .black.opacity(0.15), radius: 2, y: 1)
    }
}

/// Copies `text` to the pasteboard; the label reads "Copied" for two seconds after.
struct CopyButton: View {
    var text: String
    var title: LocalizedStringKey = "Copy"
    var prominent = false
    @State private var copied = false

    var body: some View {
        let button = Button {
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(text, forType: .string)
            copied = true
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) { copied = false }
        } label: {
            Label(copied ? "Copied" : title, systemImage: copied ? "checkmark" : "doc.on.doc")
        }
        if prominent { button.buttonStyle(.borderedProminent) } else { button }
    }
}

/// A block of text to copy: monospaced, selectable, scrolling past `maxHeight`.
struct SnippetBox: View {
    var text: String
    var maxHeight: CGFloat = 160

    var body: some View {
        ScrollView {
            Text(verbatim: text).font(.system(size: 11.5, design: .monospaced)).textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading).padding(10)
        }
        .frame(maxHeight: maxHeight)
        .background(RoundedRectangle(cornerRadius: 8).fill(Color.primary.opacity(0.05)))
        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Color.primary.opacity(0.10)))
    }
}

/// A numbered step in a setup sheet: an accent circle with the number, a title and what to do.
struct SetupStep<Content: View>: View {
    let n: Int
    let title: LocalizedStringKey
    @ViewBuilder var content: () -> Content

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Text(verbatim: "\(n)").font(.system(size: 12, weight: .bold)).foregroundStyle(.white)
                .frame(width: 22, height: 22).background(Circle().fill(Color.accentColor))
            VStack(alignment: .leading, spacing: 8) {
                Text(title).font(.headline)
                content()
            }
        }
    }
}
