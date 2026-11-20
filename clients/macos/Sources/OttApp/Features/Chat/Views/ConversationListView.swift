import OttApplication
import OttDomain
import SwiftUI

/// The sidebar: search field plus rows. Plain stacks inside a ScrollView so the same content
/// renders in the snapshot tool (`ConversationListContent`).
struct ConversationListView: View {
    @Bindable var list: ConversationListStore
    let selectedId: String?
    let myUserId: String?
    let select: (String) -> Void

    var body: some View {
        VStack(spacing: 0) {
            SearchField(text: $list.query, prompt: "Search conversations")
                .padding(.horizontal, 12).padding(.vertical, 10)
            Divider()
            ScrollView {
                ConversationListContent(list: list, selectedId: selectedId, myUserId: myUserId, select: select)
            }
        }
    }
}

/// The list body for every state: loading, error, empty, no search match, rows.
struct ConversationListContent: View {
    let list: ConversationListStore
    let selectedId: String?
    let myUserId: String?
    let select: (String) -> Void
    @State private var showArchived = false

    private func row(_ conversation: ConversationDto) -> some View {
        let model = ConversationRowModel(conversation, me: myUserId)
        let archived = ConversationDisplay.isArchived(conversation)
        let marked = conversation.markedUnreadAt != nil
        return Button { select(conversation.id) } label: {
            ConversationRow(model: model, isSelected: conversation.id == selectedId)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("conversation-\(conversation.id)")
        .contextMenu {
            Button(archived ? "Unarchive" : "Archive") { Task { await list.setArchived(conversation.id, !archived) } }
            Button(marked ? "Mark as read" : "Mark as unread") { Task { await list.setMarkedUnread(conversation.id, !marked) } }
        }
    }

    var body: some View {
        switch list.state {
        case .idle, .loading:
            StatusView(kind: .loading, title: "Loading conversations")
                .frame(minHeight: 240)
        case let .failed(message):
            StatusView(
                kind: .error, title: "Could not load conversations", message: message,
                actionTitle: "Try again", action: { Task { await list.load() } }
            ).frame(minHeight: 240)
        case .loaded:
            if list.conversations.isEmpty {
                StatusView(
                    kind: .empty, title: "No conversations yet",
                    message: "Conversations you start or are added to will show up here."
                ).frame(minHeight: 240)
            } else if list.visible.isEmpty {
                StatusView(
                    kind: .empty, title: "No matches", message: "Nothing matches “\(list.query)”.", systemImage: "magnifyingglass"
                ).frame(minHeight: 240)
            } else {
                LazyVStack(spacing: 2) {
                    ForEach(list.visibleMain) { row($0) }
                    if !list.visibleArchived.isEmpty {
                        // FR-2.11: the archive is a section under the main list, closed until asked for.
                        Button { showArchived.toggle() } label: {
                            HStack {
                                Image(systemName: showArchived ? "chevron.down" : "chevron.right").font(.caption)
                                Text("Archived (\(list.visibleArchived.count))").font(.callout.weight(.semibold))
                                Spacer()
                            }
                            .foregroundStyle(.secondary).padding(.horizontal, 10).padding(.vertical, 8)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("archived-toggle")
                        if showArchived { ForEach(list.visibleArchived) { row($0) } }
                    }
                }
                .padding(6)
            }
        }
    }
}

struct ConversationRow: View {
    let model: ConversationRowModel
    let isSelected: Bool

    var body: some View {
        HStack(spacing: 10) {
            AvatarView(name: model.title, size: 40, isGroup: model.isGroup)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline) {
                    Text(model.title).font(.body.weight(model.hasUnread ? .semibold : .regular)).lineLimit(1)
                    Spacer(minLength: 4)
                    Text(model.time).font(.caption)
                        .foregroundStyle(model.hasUnread ? Color.accentColor : .secondary)
                }
                HStack(spacing: 6) {
                    Text(model.preview).font(.callout)
                        .foregroundStyle(model.hasUnread ? .primary : .secondary).lineLimit(1)
                    Spacer(minLength: 4)
                    if model.hasUnread {
                        Circle().fill(Color.accentColor).frame(width: 9, height: 9)
                            .accessibilityLabel(model.unreadCount > 0 ? "\(model.unreadCount) unread" : "Marked as unread")
                    }
                }
            }
        }
        .padding(.horizontal, 10).padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 8).fill(isSelected ? Color.accentColor.opacity(0.18) : .clear))
        .contentShape(Rectangle())
    }
}

struct SearchField: View {
    @Binding var text: String
    let prompt: String

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
            OttTextField(text: $text, prompt: prompt)
            if !text.isEmpty {
                Button { text = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary) }
                    .buttonStyle(.plain).accessibilityLabel("Clear search")
            }
        }
        .padding(.horizontal, 8).padding(.vertical, 6)
        .background(RoundedRectangle(cornerRadius: 8).fill(Color.primary.opacity(0.07)))
    }
}
