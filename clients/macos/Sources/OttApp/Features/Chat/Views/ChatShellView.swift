import OttApplication
import OttDomain
import SwiftUI

/// The signed-in window: sidebar of conversations, thread in the detail pane.
struct ChatShellView: View {
    let chat: ChatStore
    let user: AuthUser
    let isRefreshing: Bool
    /// M4: backs the composer's attach button; nil hides it.
    var attachments: AttachmentStore?
    /// F1, F2: the QR sheet and the group invite sheets; nil hides both (previews, tests).
    var invites: InviteTools?
    /// FR-3.10, D-181: the *Online (N)* section above the conversations; nil hides it (previews, tests).
    var friendsOnline: FriendsOnlineStore?
    let signOut: () -> Void

    @State private var showingQr = false
    @State private var invitingGroup: String?

    var body: some View {
        NavigationSplitView {
            VStack(spacing: 0) {
                SidebarHeader(
                    user: user, isRefreshing: isRefreshing, reload: { Task { await chat.reloadList() } },
                    showQrCode: invites == nil ? nil : { showingQr = true }, signOut: signOut
                )
                if let friendsOnline { OnlineFriendsView(store: friendsOnline) }
                ConversationListView(
                    list: chat.list, selectedId: chat.selectedId, myUserId: user.id,
                    select: { id in Task { await chat.select(id) } }
                )
            }
            .navigationSplitViewColumnWidth(min: 260, ideal: 320, max: 420)
        } detail: {
            if let thread = chat.selectedThread {
                ThreadView(
                    store: thread, conversation: chat.selectedConversation, attachments: attachments,
                    sharedMedia: { chat.sharedMedia(for: thread.conversationId) },
                    inviteGroup: inviteAction(for: chat.selectedConversation)
                ).id(thread.conversationId)
            } else {
                StatusView(kind: .empty, title: "Select a conversation", message: "Pick one from the list to read and reply.")
            }
        }
        .task { await chat.start() }
        // The pull and its 60-second timer live while this window is on screen; frames arrive through the socket.
        .task { friendsOnline?.start() }
        .onDisappear { friendsOnline?.stop() }
        .sheet(isPresented: $showingQr) {
            if let invites {
                QrCodeSheet(tools: invites, onJoined: { conversationId in
                    showingQr = false
                    invites.openLink.reset()
                    Task { await chat.reloadList(); await chat.select(conversationId) }
                }, close: { showingQr = false })
            }
        }
        .sheet(item: Binding(get: { invitingGroup.map(InvitingGroup.init) }, set: { invitingGroup = $0?.id })) { group in
            if let invites {
                GroupInviteSheet(
                    store: invites.groupInvite(group.id),
                    groupName: chat.list.conversation(id: group.id).map(ConversationDisplay.title) ?? "this group",
                    close: { invitingGroup = nil }
                )
            }
        }
    }

    private struct InvitingGroup: Identifiable { let id: String }

    /// The invite button is the owner's, on a group: the server refuses anyone else.
    private func inviteAction(for conversation: ConversationDto?) -> (() -> Void)? {
        guard invites != nil, let conversation, conversation.kind == .group, conversation.ownerId == user.id else { return nil }
        return { invitingGroup = conversation.id }
    }
}

struct SidebarHeader: View {
    let user: AuthUser
    let isRefreshing: Bool
    let reload: () -> Void
    var showQrCode: (() -> Void)?
    let signOut: () -> Void

    var body: some View {
        HStack(spacing: 8) {
            Text("Chats").font(.title2.weight(.bold))
            Spacer()
            Button(action: reload) { Image(systemName: "arrow.clockwise").foregroundStyle(.secondary) }
                .buttonStyle(.plain).help("Reload conversations").accessibilityLabel("Reload")
            AccountMenu(user: user, isRefreshing: isRefreshing, showQrCode: showQrCode, signOut: signOut)
        }
        .padding(.horizontal, 14).padding(.top, 12).padding(.bottom, 4)
    }
}
