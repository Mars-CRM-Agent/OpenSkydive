import SwiftUI

/// The command bar's listening line. On an on-device model it ends with where the take is heard ("on this
/// computer"), which always stays whole: when the full line does not fit beside the prompt, the line drops
/// "Listening ·", and only then shortens the model name in the middle.
struct ListeningLine: View {
    let text: String
    let localModel: String?

    var body: some View {
        if let name = localModel {
            ViewThatFits(in: .horizontal) {
                Text(text).lineLimit(1)
                Text(String(ui: "\(name) · on this computer")).lineLimit(1)
                HStack(spacing: 0) {
                    Text(name).lineLimit(1).truncationMode(.middle)
                    Text(String(ui: " · on this computer")).lineLimit(1).fixedSize()
                }
            }
        } else {
            Text(text).lineLimit(1).truncationMode(.tail)
        }
    }
}
