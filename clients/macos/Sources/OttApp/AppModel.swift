import Observation
import OttApplication
import OttDomain
import OttKernel

/// What the window needs from the composition root, without knowing about adapters: the
/// session and a way to build the chat store for whoever is signed in.
@MainActor
@Observable
final class AppModel {
    let session: SessionStore
    /// True until the first `restore()` settles, so a stored session never flashes the sign-in form.
    private(set) var launching = true

    @ObservationIgnored private let chatPort: any ChatAPIPort
    @ObservationIgnored private let time: any TimeSource
    @ObservationIgnored private var chats: [String: ChatStore] = [:]

    init(session: SessionStore, chat: any ChatAPIPort, time: any TimeSource = SystemTimeSource()) {
        self.session = session; chatPort = chat; self.time = time
        // The chat cache must not outlive the account (M2 adds the SQLite wipe beside this).
        session.addSignOutHook { [weak self] in self?.dropChats() }
    }

    func launch() async {
        await session.restore()
        launching = false
    }

    /// One store per signed-in user, created on first use.
    func chat(for user: AuthUser) -> ChatStore {
        if let existing = chats[user.id] { return existing }
        let store = ChatStore(chat: chatPort, myUserId: user.id, time: time)
        chats[user.id] = store
        return store
    }

    func signOut() async { await session.signOut() }

    private func dropChats() {
        for store in chats.values { store.reset() }
        chats = [:]
    }
}
