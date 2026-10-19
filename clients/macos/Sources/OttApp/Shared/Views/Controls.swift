import SwiftUI

// `ImageRenderer` cannot draw AppKit-backed controls (TextField, Menu, bordered buttons come out
// as yellow "prohibited" tiles). The app therefore uses pure-SwiftUI button styles everywhere,
// and swaps only the text input and the menu for a look-alike when `snapshotMode` is on.

private struct SnapshotModeKey: EnvironmentKey { static let defaultValue = false }

extension EnvironmentValues {
    var snapshotMode: Bool {
        get { self[SnapshotModeKey.self] }
        set { self[SnapshotModeKey.self] = newValue }
    }
}

/// A single-line (or growing) text input. Live: a plain `TextField`/`SecureField`. Snapshot: text.
struct OttTextField: View {
    @Binding var text: String
    let prompt: String
    var secure = false
    var vertical = false
    @Environment(\.snapshotMode) private var snapshot

    var body: some View {
        if snapshot {
            Text(shown).foregroundStyle(text.isEmpty ? Color.secondary : Color.primary)
                .lineLimit(vertical ? 6 : 1)
                .frame(maxWidth: .infinity, alignment: .leading)
        } else if secure {
            SecureField("", text: $text, prompt: Text(prompt)).textFieldStyle(.plain)
        } else if vertical {
            TextField("", text: $text, prompt: Text(prompt), axis: .vertical).textFieldStyle(.plain).lineLimit(1...6)
        } else {
            TextField("", text: $text, prompt: Text(prompt)).textFieldStyle(.plain)
        }
    }

    private var shown: String {
        if text.isEmpty { return prompt }
        return secure ? String(repeating: "•", count: text.count) : text
    }
}

/// The bordered box around a text input.
struct FieldBox<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        content
            .padding(.horizontal, 10).padding(.vertical, 7)
            .background(RoundedRectangle(cornerRadius: 7).fill(Color.primary.opacity(0.05)))
            .overlay(RoundedRectangle(cornerRadius: 7).strokeBorder(Color.primary.opacity(0.18), lineWidth: 1))
    }
}

struct PrimaryButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { PrimaryBody(configuration: configuration) }

    private struct PrimaryBody: View {
        let configuration: ButtonStyleConfiguration
        @Environment(\.isEnabled) private var enabled

        var body: some View {
            configuration.label
                .font(.body.weight(.medium)).foregroundStyle(.white)
                .padding(.vertical, 8).frame(maxWidth: .infinity)
                .background(RoundedRectangle(cornerRadius: 8).fill(Color.accentColor.opacity(enabled ? (configuration.isPressed ? 0.8 : 1) : 0.4)))
        }
    }
}

struct SecondaryButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .padding(.horizontal, 14).padding(.vertical, 6)
            .background(RoundedRectangle(cornerRadius: 7).fill(Color.primary.opacity(configuration.isPressed ? 0.16 : 0.1)))
    }
}

struct LinkButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.foregroundStyle(Color.accentColor).opacity(configuration.isPressed ? 0.6 : 1)
    }
}

/// `ProgressView` in the app, a static glyph in snapshots (AppKit-backed, so it cannot render).
struct Spinner: View {
    enum Size { case mini, small, regular }
    var size: Size = .regular
    @Environment(\.snapshotMode) private var snapshot

    var body: some View {
        if snapshot {
            Image(systemName: "circle.dotted").font(.system(size: points)).foregroundStyle(.secondary)
        } else {
            ProgressView().controlSize(controlSize)
        }
    }

    private var points: CGFloat { switch size { case .mini: 10; case .small: 14; case .regular: 22 } }
    private var controlSize: ControlSize { switch size { case .mini: .mini; case .small: .small; case .regular: .regular } }
}
