import OttApplication
import SwiftUI

/// Minimal content of the quick-reply panel. Not one of the chat feature's views: it only knows
/// `QuickReplyStore`.
struct QuickReplyView: View {
    let store: QuickReplyStore
    /// Draft text shown as plain text instead of a field. `ImageRenderer` cannot draw AppKit
    /// text fields, so snapshots set this.
    var staticDraft = false
    @FocusState private var focused: Bool

    private var draft: Binding<String> {
        Binding(get: { store.state.draft }, set: { store.setDraft($0) })
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(store.state.target?.title ?? "")
                    .font(.headline)
                    .lineLimit(1)
                Spacer()
                Text("esc")
                    .font(.caption2.monospaced())
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 5).padding(.vertical, 2)
                    .overlay(RoundedRectangle(cornerRadius: 4).stroke(.secondary.opacity(0.5)))
            }
            field
            if case let .failed(_, _, message) = store.state {
                Label(message, systemImage: "exclamationmark.triangle.fill")
                    .font(.caption)
                    .foregroundStyle(.red)
                    .fixedSize(horizontal: false, vertical: true)
            }
            HStack {
                if case .sending = store.state { ProgressView().controlSize(.small) }
                Spacer()
                Button { Task { await store.send() } } label: {
                    Text(sendTitle)
                        .font(.callout.weight(.semibold))
                        .foregroundStyle(Color.white)
                        .padding(.horizontal, 14).padding(.vertical, 5)
                        .background(Capsule().fill(store.state.canSend ? Color.accentColor : Color.gray.opacity(0.5)))
                }
                .buttonStyle(.plain)
                .keyboardShortcut(.return, modifiers: [])
                .disabled(!store.state.canSend)
            }
        }
        .padding(14)
        .frame(width: 420)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12))
        .onExitCommand { store.hide() }
        .onAppear { focused = true }
    }

    @ViewBuilder private var field: some View {
        if staticDraft {
            Text(store.state.draft.isEmpty ? "Reply" : store.state.draft)
                .foregroundStyle(store.state.draft.isEmpty ? Color.secondary : Color.primary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(8)
                .background(.background, in: RoundedRectangle(cornerRadius: 8))
        } else {
            TextField("Reply", text: draft, axis: .vertical)
                .textFieldStyle(.plain)
                .lineLimit(1...6)
                .focused($focused)
                .disabled({ if case .sending = store.state { true } else { false } }())
                .padding(8)
                .background(.background, in: RoundedRectangle(cornerRadius: 8))
        }
    }

    private var sendTitle: String {
        if case .failed = store.state { "Retry" } else { "Send" }
    }
}
