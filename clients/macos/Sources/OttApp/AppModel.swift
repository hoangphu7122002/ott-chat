import Observation
import OttApplication
import OttDomain
import OttKernel

/// What the window needs from the composition root, without knowing about adapters: the
/// session and a way to build the chat store for whoever is signed in.
///
/// It also joins the pieces that do not know each other: the chat store feeds the Mac shell
/// (Dock badge, banners, selection shared with `NavigationStore`) and the live controller feeds
/// the chat store.
@MainActor
@Observable
final class AppModel {
    let session: SessionStore
    /// True until the first `restore()` settles, so a stored session never flashes the sign-in form.
    private(set) var launching = true

    @ObservationIgnored private let chatPort: any ChatAPIPort
    @ObservationIgnored private let peoplePort: any PeopleAPIPort
    @ObservationIgnored private let friendQrPort: any FriendQrAPIPort
    @ObservationIgnored private let invitePort: any GroupInviteAPIPort
    @ObservationIgnored private let pollPort: any PollAPIPort
    @ObservationIgnored private let linkPreviewPort: any LinkPreviewAPIPort
    /// Settings > Privacy (FR-3.9).
    let privacy: PrivacyStore
    @ObservationIgnored private let live: LiveController?
    @ObservationIgnored private let shell: ShellComposition?
    @ObservationIgnored private let media: MediaServices?
    @ObservationIgnored private let time: any TimeSource
    @ObservationIgnored private var chats: [String: ChatStore] = [:]
    @ObservationIgnored private var inviteTools: [String: InviteTools] = [:]
    @ObservationIgnored private var groupInvites: [String: GroupInviteStore] = [:]
    @ObservationIgnored private var attachmentStores: [String: AttachmentStore] = [:]
    @ObservationIgnored private var friendsOnlineStores: [String: FriendsOnlineStore] = [:]

    init(composition: AppComposition, time: any TimeSource = SystemTimeSource()) {
        session = composition.session; chatPort = composition.chat
        peoplePort = composition.people; friendQrPort = composition.friendQr; invitePort = composition.invites
        pollPort = composition.polls; linkPreviewPort = composition.linkPreviews
        privacy = PrivacyStore(people: composition.people)
        live = composition.live; shell = composition.shell; media = composition.media; self.time = time
        // The chat state must not outlive the account; the SQLite wipe is `LiveController.signOut`.
        session.addSignOutHook { [weak self] in self?.dropChats() }
    }

    func launch() async {
        shell?.start()
        await session.restore()
        launching = false
    }

    /// One store per signed-in user, created on first use.
    func chat(for user: AuthUser) -> ChatStore {
        if let existing = chats[user.id] { return existing }
        let store = ChatStore(
            chat: chatPort, myUserId: user.id, live: live, time: time,
            polls: pollPort, linkPreviews: LinkPreviewStore(port: linkPreviewPort)
        )
        if let live { store.ingest(from: live) }
        if let shell { wire(store, to: shell) }
        chats[user.id] = store
        return store
    }

    /// The composer's attach button store, one per signed-in user like the chat store, so the next
    /// account never sees this one's files. nil without media services.
    func attachments(for user: AuthUser) -> AttachmentStore? {
        if let existing = attachmentStores[user.id] { return existing }
        guard let store = media?.makeAttachmentStore() else { return nil }
        // A stored message shows in its thread without waiting for the socket or sync.
        let chatStore = chat(for: user)
        store.onSent = { [weak chatStore] message in chatStore?.ingest([message]) }
        attachmentStores[user.id] = store
        return store
    }

    /// The QR sheet's stores and the group invite stores, one set per signed-in user (F1, F2). Dropped on
    /// sign-out like the chat state: the next account must not see this one's QR or links.
    func invites(for user: AuthUser) -> InviteTools {
        if let existing = inviteTools[user.id] { return existing }
        let tools = InviteTools(
            myQr: MyQrStore(qr: friendQrPort),
            openLink: OpenLinkStore(qr: friendQrPort, people: peoplePort, invites: invitePort, myUserId: user.id),
            groupInvite: { [unowned self] conversationId in
                if let existing = self.groupInvites[conversationId] { return existing }
                let store = GroupInviteStore(conversationId: conversationId, invites: self.invitePort)
                self.groupInvites[conversationId] = store
                return store
            }
        )
        inviteTools[user.id] = tools
        return tools
    }

    /// Friends online (FR-3.10, D-181), one store per signed-in user. Follows the socket's `presence` frames,
    /// reconnects and activation, and pauses its 60-second timer while the app is inactive. Dropped on
    /// sign-out like the chat state: the next account must not see this one's friends.
    func friendsOnline(for user: AuthUser) -> FriendsOnlineStore {
        if let existing = friendsOnlineStores[user.id] { return existing }
        let socket = live?.socket
        let store = FriendsOnlineStore(
            chat: chatPort, people: peoplePort,
            isActive: { socket?.isActive ?? true }
        )
        if let socket { store.attach(to: socket) }
        friendsOnlineStores[user.id] = store
        return store
    }

    func signOut() async { await session.signOut() }

    private func wire(_ store: ChatStore, to shell: ShellComposition) {
        store.onListChanged = { shell.badge.update(conversations: $0) }
        store.onConversationRead = { id in Task { await shell.notifications.conversationRead(id) } }
        store.onSelectionChanged = { shell.navigation.select($0) }
        store.onIncomingMessage = { [weak store] message in
            let conversation = store?.list.conversation(id: message.conversationId)
            let title = conversation.map(ConversationDisplay.title) ?? "ott chat"
            let isGroup = conversation.map { $0.kind != .direct } ?? false
            Task { await shell.notifications.messageArrived(message, conversationTitle: title, isGroup: isGroup) }
        }
        follow(shell.navigation, with: store)
    }

    /// A notification tap or a quick-reply opens a conversation through `NavigationStore`; the
    /// chat store follows. The other direction is `onSelectionChanged`.
    private func follow(_ navigation: NavigationStore, with store: ChatStore) {
        withObservationTracking {
            _ = navigation.selectedConversationId
        } onChange: { [weak self, weak store] in
            Task { @MainActor in
                guard let self, let store, self.chats.values.contains(where: { $0 === store }) else { return }
                if navigation.selectedConversationId != store.selectedId {
                    await store.select(navigation.selectedConversationId)
                }
                self.follow(navigation, with: store)
            }
        }
    }

    private func dropChats() {
        for store in chats.values { store.reset() }
        chats = [:]
        for tools in inviteTools.values { tools.myQr.reset(); tools.openLink.reset() }
        for store in groupInvites.values { store.forgetToken() }
        inviteTools = [:]
        groupInvites = [:]
        for store in attachmentStores.values { store.reset() }
        attachmentStores = [:]
        for store in friendsOnlineStores.values { store.reset() }
        friendsOnlineStores = [:]
        shell?.badge.clear()
    }
}
