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
    let signOut: () -> Void

    var body: some View {
        NavigationSplitView {
            VStack(spacing: 0) {
                SidebarHeader(user: user, isRefreshing: isRefreshing, reload: { Task { await chat.reloadList() } }, signOut: signOut)
                ConversationListView(
                    list: chat.list, selectedId: chat.selectedId, myUserId: user.id,
                    select: { id in Task { await chat.select(id) } }
                )
            }
            .navigationSplitViewColumnWidth(min: 260, ideal: 320, max: 420)
        } detail: {
            if let thread = chat.selectedThread {
                ThreadView(store: thread, conversation: chat.selectedConversation, attachments: attachments).id(thread.conversationId)
            } else {
                StatusView(kind: .empty, title: "Select a conversation", message: "Pick one from the list to read and reply.")
            }
        }
        .task {
            // A stored message shows in its thread without waiting for the socket or sync.
            attachments?.onSent = { [chat] message in chat.ingest([message]) }
            await chat.start()
        }
    }
}

struct SidebarHeader: View {
    let user: AuthUser
    let isRefreshing: Bool
    let reload: () -> Void
    let signOut: () -> Void

    var body: some View {
        HStack(spacing: 8) {
            Text("Chats").font(.title2.weight(.bold))
            Spacer()
            Button(action: reload) { Image(systemName: "arrow.clockwise").foregroundStyle(.secondary) }
                .buttonStyle(.plain).help("Reload conversations").accessibilityLabel("Reload")
            AccountMenu(user: user, isRefreshing: isRefreshing, signOut: signOut)
        }
        .padding(.horizontal, 14).padding(.top, 12).padding(.bottom, 4)
    }
}
