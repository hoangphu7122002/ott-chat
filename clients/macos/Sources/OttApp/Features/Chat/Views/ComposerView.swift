import OttApplication
import OttDomain
import SwiftUI
import UniformTypeIdentifiers

struct ComposerView: View {
    @Bindable var model: ComposerViewModel
    @FocusState private var focused: Bool
    @State private var importing = false

    var body: some View {
        VStack(spacing: 6) {
            ForEach(model.pendingAttachments) { item in
                AttachmentChip(item: item, retry: { model.attachments?.retry(item.id) }, remove: { model.attachments?.remove(item.id) })
            }
            HStack(alignment: .bottom, spacing: 8) {
                if model.attachments != nil {
                    Button { importing = true } label: {
                        Image(systemName: "paperclip").font(.system(size: 18)).foregroundStyle(.secondary)
                            .frame(width: 28, height: 28)
                    }
                    .buttonStyle(.plain).help("Attach a file").accessibilityLabel("Attach")
                }
                OttTextField(text: $model.draft, prompt: "Message", vertical: true)
                    .focused($focused)
                    // A vertical field takes Return as a newline and never fires onSubmit. Return
                    // sends, Shift-Return falls through to the field and breaks the line.
                    .onKeyPress(.return, phases: .down) { press in
                        guard !press.modifiers.contains(.shift) else { return .ignored }
                        if model.canSend { Task { await model.send() } }
                        return .handled
                    }
                    .padding(.horizontal, 12).padding(.vertical, 8)
                    .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(Color.primary.opacity(0.07)))
                Button { Task { await model.send() } } label: {
                    Image(systemName: "arrow.up.circle.fill").font(.system(size: 28))
                }
                .buttonStyle(.plain).foregroundStyle(model.canSend ? Color.accentColor : Color.secondary.opacity(0.5))
                .disabled(!model.canSend).accessibilityLabel("Send")
                .keyboardShortcut(.return, modifiers: .command)
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 10)
        .onAppear { focused = true }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.png, .jpeg, .webP, .gif, .mpeg4Movie, .pdf]) { result in
            guard case let .success(url) = result else { return }
            // The importer hands a security-scoped URL; the pipeline reads the file at once.
            let scoped = url.startAccessingSecurityScopedResource()
            model.attach(url)
            if scoped { DispatchQueue.main.asyncAfter(deadline: .now() + 30) { url.stopAccessingSecurityScopedResource() } }
        }
    }
}

/// One file on its way: name, progress or the reason it failed, Retry and remove.
struct AttachmentChip: View {
    let item: Attachment
    let retry: () -> Void
    let remove: () -> Void

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "doc").foregroundStyle(.secondary)
            Text(item.file?.filename ?? "File").lineLimit(1)
            Spacer(minLength: 8)
            switch item.state {
            case .picking, .processing:
                Spinner(size: .mini)
            case let .uploading(fraction):
                ProgressView(value: fraction).frame(width: 80)
            case let .failed(failure):
                Text(failure.message).font(.caption).foregroundStyle(.red).lineLimit(1)
                if failure.canRetry { Button("Retry", action: retry).buttonStyle(LinkButtonStyle()) }
            case .sent:
                EmptyView()
            }
            Button(action: remove) { Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary) }
                .buttonStyle(.plain).accessibilityLabel("Remove attachment")
        }
        .font(.callout)
        .padding(.horizontal, 12).padding(.vertical, 6)
        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Color.primary.opacity(0.07)))
    }
}
