import OttApplication
import OttDomain
import SwiftUI

/// The detail pane: header, scrolling messages, composer.
struct ThreadView: View {
    let store: ThreadStore
    let conversation: ConversationDto?
    /// FR-5.15: builds the shared-media panel's store; nil hides the button.
    var sharedMedia: (() -> SharedMediaStore)?
    /// F2: opens the owner's invite-link sheet; nil on a direct chat and for a member.
    var inviteGroup: (() -> Void)?

    @State private var composer: ComposerViewModel
    @State private var sharing: SharedMediaStore?

    init(store: ThreadStore, conversation: ConversationDto?, attachments: AttachmentStore? = nil, sharedMedia: (() -> SharedMediaStore)? = nil, inviteGroup: (() -> Void)? = nil) {
        self.store = store; self.conversation = conversation; self.sharedMedia = sharedMedia; self.inviteGroup = inviteGroup
        _composer = State(initialValue: ComposerViewModel(thread: store, attachments: attachments))
    }

    var body: some View {
        VStack(spacing: 0) {
            ThreadHeader(
                conversation: conversation, memberCount: store.members?.items.count,
                showShared: sharedMedia.map { make in { sharing = make() } },
                inviteGroup: inviteGroup
            )
            Divider()
            ScrollViewReader { proxy in
                ScrollView {
                    ThreadBody(store: store, conversation: conversation) {
                        let anchor = store.rows.first?.id
                        Task {
                            await store.loadOlder()
                            if let anchor { proxy.scrollTo(anchor, anchor: .top) }
                        }
                    }
                }
                .defaultScrollAnchor(.bottom)
                .onChange(of: store.rows.last?.id) { _, last in
                    if let last { withAnimation(.easeOut(duration: 0.15)) { proxy.scrollTo(last, anchor: .bottom) } }
                }
            }
            if let error = store.actionError {
                ErrorBanner(text: error) { store.dismissActionError() }
            }
            Divider()
            ComposerView(model: composer)
        }
        .sheet(item: $sharing) { SharedMediaView(store: $0) }
    }
}

struct ThreadHeader: View {
    let conversation: ConversationDto?
    let memberCount: Int?
    var showShared: (() -> Void)?
    var inviteGroup: (() -> Void)?

    private var title: String { conversation.map(ConversationDisplay.title) ?? "Conversation" }
    private var isGroup: Bool { conversation?.kind == .group }

    var body: some View {
        HStack(spacing: 10) {
            AvatarView(name: title, size: 32, isGroup: isGroup)
            VStack(alignment: .leading, spacing: 0) {
                Text(title).font(.headline).lineLimit(1)
                if isGroup, let memberCount {
                    Text("\(memberCount) members").font(.caption).foregroundStyle(.secondary)
                }
            }
            Spacer()
            if let showShared {
                Button(action: showShared) { Image(systemName: "photo.on.rectangle.angled").foregroundStyle(.secondary) }
                    .buttonStyle(.plain).help("Shared photos, files and links").accessibilityLabel("Shared media")
                    .accessibilityIdentifier("shared-media-button")
            }
            if let inviteGroup {
                Button(action: inviteGroup) { Image(systemName: "link.badge.plus").foregroundStyle(.secondary) }
                    .buttonStyle(.plain).help("Invite link").accessibilityLabel("Invite link")
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 10)
    }
}

/// The scrolled content for every thread state. Plain stacks, so the snapshot tool renders it.
struct ThreadBody: View {
    let store: ThreadStore
    let conversation: ConversationDto?
    var onNeedOlder: () -> Void = {}

    private var isGroup: Bool { conversation?.kind == .group }

    var body: some View {
        switch store.load {
        case .loading:
            StatusView(kind: .loading, title: "Loading messages").frame(minHeight: 320)
        case let .failed(message):
            StatusView(
                kind: .error, title: "Could not load this conversation", message: message,
                actionTitle: "Try again", action: { Task { await store.open() } }
            ).frame(minHeight: 320)
        case .loaded:
            if store.isEmpty {
                StatusView(kind: .empty, title: "No messages yet", message: "Say hello to start the conversation.", systemImage: "hand.wave")
                    .frame(minHeight: 320)
            } else {
                messages
            }
        }
    }

    private var messages: some View {
        let rows = store.rows
        let receiptSeq = store.receiptSeq
        let names = store.names
        return LazyVStack(spacing: 0) {
            top
            ForEach(rows) { row in
                if row.opensDay { DayHeaderView(label: ConversationDisplay.dayLabel(row.message.createdAt)) }
                Group {
                    switch row.kind {
                    case .system:
                        SystemLineView(text: systemText(row.message, names: names))
                    case .message:
                        MessageRowView(
                            row: row, isGroup: isGroup,
                            receipt: receiptText(row, receiptSeq: receiptSeq),
                            actions: actions(for: row.message),
                            linkPreviews: store.linkPreviews
                        )
                    }
                }
                .padding(.top, row.kind == .message && !row.startsRun ? 0 : 8)
                .id(row.id)
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
    }

    @ViewBuilder private var top: some View {
        if store.loadingOlder {
            HStack(spacing: 6) { Spinner(size: .small); Text("Loading earlier messages").font(.caption).foregroundStyle(.secondary) }
                .frame(maxWidth: .infinity).padding(.vertical, 8)
        } else if let error = store.olderError {
            HStack(spacing: 8) {
                Text(error).font(.caption).foregroundStyle(.red).lineLimit(2)
                Button("Retry", action: onNeedOlder).buttonStyle(LinkButtonStyle()).font(.caption)
            }.frame(maxWidth: .infinity).padding(.vertical, 8)
        } else if store.hasMore {
            Color.clear.frame(height: 1).onAppear(perform: onNeedOlder)
        } else {
            Text("Beginning of the conversation").font(.caption).foregroundStyle(.tertiary)
                .frame(maxWidth: .infinity).padding(.vertical, 8)
        }
    }

    private func systemText(_ message: ChatMessage, names: [String: String]) -> String {
        guard let event = message.system else { return message.body }
        let resolved = SystemLine.threadNames(message, known: names)
        // While members are loading, hold a neutral placeholder rather than flashing "Unknown user".
        if store.members == nil, !SystemLine.unresolved(event, names: resolved, me: store.myUserId).isEmpty { return "…" }
        return SystemLine.text(event, SystemLine.Names(me: store.myUserId, names: resolved)) ?? ""
    }

    private func receiptText(_ row: ThreadLayout.Row, receiptSeq: Int?) -> String? {
        guard row.isMine, let seq = row.message.seq, seq == receiptSeq else { return nil }
        if isGroup { return "Seen by \(store.seenByCount(seq: seq))" }
        return "Seen"
    }

    private func actions(for message: ChatMessage) -> MessageActions {
        let id = message.clientMsgId
        return MessageActions(
            react: { code in Task { await store.toggleReaction(clientMsgId: id, code: code) } },
            retract: { Task { await store.retract(clientMsgId: id) } },
            retry: { Task { await store.retry(clientMsgId: id) } },
            discard: { store.discard(clientMsgId: id) },
            vote: { optionId in Task { await store.vote(clientMsgId: id, optionId: optionId) } },
            closePoll: { Task { await store.closePoll(clientMsgId: id) } }
        )
    }
}

struct ErrorBanner: View {
    let text: String
    let dismiss: () -> Void

    var body: some View {
        HStack {
            Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.orange)
            Text(text).font(.callout).lineLimit(2)
            Spacer()
            Button("Dismiss", action: dismiss).buttonStyle(LinkButtonStyle())
        }
        .padding(.horizontal, 16).padding(.vertical, 8)
        .background(Color.orange.opacity(0.12))
    }
}
