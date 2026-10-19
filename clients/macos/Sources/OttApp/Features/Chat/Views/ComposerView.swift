import SwiftUI

struct ComposerView: View {
    @Bindable var model: ComposerViewModel
    @FocusState private var focused: Bool

    var body: some View {
        HStack(alignment: .bottom, spacing: 8) {
            OttTextField(text: $model.draft, prompt: "Message", vertical: true)
                .focused($focused)
                .onSubmit { Task { await model.send() } }
                .padding(.horizontal, 12).padding(.vertical, 8)
                .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(Color.primary.opacity(0.07)))
            Button { Task { await model.send() } } label: {
                Image(systemName: "arrow.up.circle.fill").font(.system(size: 28))
            }
            .buttonStyle(.plain).foregroundStyle(model.canSend ? Color.accentColor : Color.secondary.opacity(0.5))
            .disabled(!model.canSend).accessibilityLabel("Send")
            .keyboardShortcut(.return, modifiers: .command)
        }
        .padding(.horizontal, 16).padding(.vertical, 10)
        .onAppear { focused = true }
    }
}
