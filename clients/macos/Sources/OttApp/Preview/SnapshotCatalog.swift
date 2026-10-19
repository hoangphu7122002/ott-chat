import OttApplication
import OttDomain
import OttKernel
import SwiftUI

/// One renderable view state for the SnapshotTool (plan L7).
public struct SnapshotScene {
    public let name: String
    public let size: CGSize
    public let view: AnyView
}

/// Builds every view state from fake ports. `NavigationSplitView`, `List` and AppKit-backed
/// controls do not render under `ImageRenderer`, so chat windows are composed from the same
/// leaf views (`SidebarHeader`, `ConversationListContent`, `ThreadHeader`, `ThreadBody`,
/// `ComposerView`) in a plain `HStack`.
@MainActor
public enum SnapshotCatalog {
    public static func scenes() async -> [SnapshotScene] {
        var out: [SnapshotScene] = []
        let auth = CGSize(width: 820, height: 560)
        let window = CGSize(width: 1040, height: 700)

        // Auth
        out.append(await authScene("auth-signed-out", .signedOut, size: auth))
        out.append(await authScene("auth-signing-in", .signingIn, size: auth))
        out.append(await authScene("auth-error", .error, size: auth))
        out.append(await authScene("auth-signed-out-dark", .signedOut, size: auth, dark: true))

        // Sidebar and shell states
        out.append(await shell("list-loading", list: .loading, thread: .none, size: window))
        out.append(await shell("list-error", list: .failed, thread: .none, size: window))
        out.append(await shell("list-empty", list: .empty, thread: .none, size: window))
        out.append(await shell("list-no-selection", list: .full, thread: .none, size: window))
        out.append(await shell("list-search-no-match", list: .searchNoMatch, thread: .none, size: window))

        // Thread states
        out.append(await shell("thread-loading", list: .full, thread: .loading, size: window))
        out.append(await shell("thread-error", list: .full, thread: .failed, size: window))
        out.append(await shell("thread-empty", list: .full, thread: .empty, size: window))
        out.append(await shell("thread-group", list: .full, thread: .group, size: CGSize(width: 1040, height: 920)))
        out.append(await shell("thread-sending", list: .full, thread: .sending, size: window))
        out.append(await shell("thread-failed", list: .full, thread: .failedSend, size: window))
        out.append(await shell("thread-group-dark", list: .full, thread: .group, size: CGSize(width: 1040, height: 920), dark: true))
        return out
    }

    // MARK: - Auth

    private enum AuthMode { case signedOut, signingIn, error }

    private static func authScene(_ name: String, _ mode: AuthMode, size: CGSize, dark: Bool = false) async -> SnapshotScene {
        let port = FixtureAuthPort()
        switch mode {
        case .signedOut: break
        case .signingIn: port.mode = .hang
        case .error: port.mode = .fail(.invalidCredentials("Invalid login credentials"))
        }
        let session = SessionStore(gateway: FixtureGateway(), auth: port, tokenStore: FixtureTokenStore())
        let model = SignInViewModel(session: session)
        if mode != .signedOut {
            model.email = "you@example.com"; model.password = "hunter2hunter2"
            let task = Task { await session.signIn(email: model.email, password: model.password) }
            _ = task
            try? await Task.sleep(for: .milliseconds(150))
        }
        let view = SignInView(model: model)
        return scene(name, size: size, dark: dark, AnyView(view))
    }

    // MARK: - Chat window

    private enum ListMode { case loading, failed, empty, full, searchNoMatch }
    private enum ThreadMode { case none, loading, failed, empty, group, sending, failedSend }

    private static func shell(_ name: String, list: ListMode, thread: ThreadMode, size: CGSize, dark: Bool = false) async -> SnapshotScene {
        let me = Fixture.me
        // Sidebar
        let listPort = FixtureChatPort()
        switch list {
        case .loading: listPort.hangLoading = true
        case .failed: listPort.conversationsResult = .failure(.transport("The network connection was lost."))
        case .empty: listPort.conversationsResult = .success([])
        case .full, .searchNoMatch: listPort.conversationsResult = .success(Fixture.conversations())
        }
        let listStore = ConversationListStore(chat: listPort)
        let loading = Task { await listStore.load() }
        try? await Task.sleep(for: .milliseconds(80))
        if list == .loading { loading.cancel() }
        if list == .searchNoMatch { listStore.query = "zebra" }

        // Thread
        var threadStore: ThreadStore?
        var conversation: ConversationDto?
        var selected: String?
        if thread != .none {
            let isGroup = thread == .group
            selected = isGroup ? "c-trip" : "c-linh"
            conversation = Fixture.conversations().first { $0.id == selected }
            let port = FixtureChatPort()
            port.messagesResult = .success(MessagePageDto(items: isGroup ? Fixture.groupMessages() : Fixture.directMessages(), nextBeforeSeq: nil))
            port.membersResult = .success(isGroup ? Fixture.groupMembers() : Fixture.directMembers())
            switch thread {
            case .loading: port.hangLoading = true
            case .failed: port.messagesResult = .failure(.server(ServerError(status: 500, code: .internal, message: "Something went wrong on our side.")))
            case .empty: port.messagesResult = .success(MessagePageDto(items: [], nextBeforeSeq: nil))
            case .sending: port.sendMode = .hang
            case .failedSend: port.sendMode = .fail(.transport("offline"))
            default: break
            }
            let store = ThreadStore(conversationId: selected ?? "", myUserId: me.id, chat: port)
            let open = Task { await store.open() }
            try? await Task.sleep(for: .milliseconds(120))
            if thread == .loading { open.cancel() }
            if thread == .sending {
                Task { await store.send("On my way, see you in ten!") }
                try? await Task.sleep(for: .milliseconds(80))
            }
            if thread == .failedSend {
                await store.send("On my way, see you in ten!")
            }
            threadStore = store
        }

        let view = ChatWindowSnapshot(list: listStore, selectedId: selected, user: me, thread: threadStore, conversation: conversation)
        return scene(name, size: size, dark: dark, AnyView(view))
    }

    private static func scene(_ name: String, size: CGSize, dark: Bool, _ content: AnyView) -> SnapshotScene {
        let themed = content
            .frame(width: size.width, height: size.height)
            .background(Color(nsColor: .windowBackgroundColor))
            .environment(\.colorScheme, dark ? .dark : .light)
            .environment(\.snapshotMode, true)
        return SnapshotScene(name: name, size: size, view: AnyView(themed))
    }
}

/// A chat window drawn from the same leaf views as `ChatShellView`, without split-view chrome.
struct ChatWindowSnapshot: View {
    let list: ConversationListStore
    let selectedId: String?
    let user: AuthUser
    let thread: ThreadStore?
    let conversation: ConversationDto?

    var body: some View {
        HStack(spacing: 0) {
            VStack(spacing: 0) {
                SidebarHeader(user: user, isRefreshing: false, reload: {}, signOut: {})
                SearchField(text: .constant(list.query), prompt: "Search conversations")
                    .padding(.horizontal, 12).padding(.vertical, 10)
                Divider()
                ConversationListContent(list: list, selectedId: selectedId, myUserId: user.id, select: { _ in })
                Spacer(minLength: 0)
            }
            .frame(width: 320)
            .background(Color.primary.opacity(0.04))
            Divider()
            detail.frame(maxWidth: .infinity)
        }
    }

    @ViewBuilder private var detail: some View {
        if let thread {
            VStack(spacing: 0) {
                ThreadHeader(conversation: conversation, memberCount: thread.members?.items.count)
                Divider()
                ThreadBody(store: thread, conversation: conversation)
                    .frame(maxHeight: .infinity, alignment: .bottom)
                    .clipped()
                Divider()
                ComposerView(model: ComposerViewModel(thread: thread))
            }
        } else {
            StatusView(kind: .empty, title: "Select a conversation", message: "Pick one from the list to read and reply.")
        }
    }
}
