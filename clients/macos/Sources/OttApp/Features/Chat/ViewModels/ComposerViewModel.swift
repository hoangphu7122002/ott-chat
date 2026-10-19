import Foundation
import Observation
import OttApplication

/// The composer's draft. Sending clears the field at once (the message is drawn as `sending`
/// by the thread store), so the user can keep typing while it is in flight.
@MainActor
@Observable
final class ComposerViewModel {
    var draft = ""

    private let thread: ThreadStore
    /// M4: uploads and sends files. nil in previews, where the attach button is hidden.
    let attachments: AttachmentStore?

    init(thread: ThreadStore, attachments: AttachmentStore? = nil) {
        self.thread = thread; self.attachments = attachments
    }

    /// The files of this conversation that are still being sent or failed (sent ones are drawn by the thread).
    var pendingAttachments: [Attachment] {
        (attachments?.items(in: thread.conversationId) ?? []).filter { $0.state != .sent }
    }

    func attach(_ url: URL) {
        attachments?.attach(conversationId: thread.conversationId, fileURL: url)
    }

    var canSend: Bool { !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    /// Returns after the send settles (sent or failed); the draft is cleared before the first await.
    func send() async {
        guard canSend else { return }
        let body = draft
        draft = ""
        await thread.send(body)
    }
}
