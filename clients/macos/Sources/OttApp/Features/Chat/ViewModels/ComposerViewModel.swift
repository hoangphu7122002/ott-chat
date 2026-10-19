import Observation
import OttApplication

/// The composer's draft. Sending clears the field at once (the message is drawn as `sending`
/// by the thread store), so the user can keep typing while it is in flight.
@MainActor
@Observable
final class ComposerViewModel {
    var draft = ""

    private let thread: ThreadStore

    init(thread: ThreadStore) { self.thread = thread }

    var canSend: Bool { !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    /// Returns after the send settles (sent or failed); the draft is cleared before the first await.
    func send() async {
        guard canSend else { return }
        let body = draft
        draft = ""
        await thread.send(body)
    }
}
