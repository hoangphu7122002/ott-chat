import SwiftUI
import OttApplication
import OttDomain

/// The messages moderation retracted, newest first.
struct ModerationView: View {
    let store: ModerationStore

    private let time = Column.fixed(140)
    private let sender = Column.fixed(130)
    private let conversation = Column.fixed(150)
    private let reason = Column.fixed(150)
    private let text = Column.flex(minimum: 200)

    var body: some View {
        AdminPage(title: "Moderation log") {
            EmptyView()
        } content: {
            let list = store.list
            switch list.state {
            case .idle, .loading:
                LoadingLine(text: "Loading the moderation log…")
            case let .failed(detail):
                ErrorLine(text: "Could not load the moderation log.", detail: detail) { Task { await store.load() } }
            case .loaded:
                if list.items.isEmpty {
                    EmptyLine(text: "No message has been removed by moderation.")
                } else {
                    table(list)
                }
            }
        }
        .task { if store.list.state == .idle { await store.load() } }
    }

    private func table(_ list: PagedListStore<ModerationEntryDto>) -> some View {
        Panel {
            VStack(spacing: 0) {
                HStack(alignment: .top, spacing: 12) {
                    TableHeaderText("Time").column(time)
                    TableHeaderText("Sender").column(sender)
                    TableHeaderText("Conversation").column(conversation)
                    TableHeaderText("Reason").column(reason)
                    TableHeaderText("Original text").column(text)
                }
                .padding(.horizontal, 12).padding(.vertical, 8)
                Divider()
                LazyVStack(spacing: 0) {
                    ForEach(list.items) { entry in
                        HStack(alignment: .top, spacing: 12) {
                            Text(AdminFormat.dateTime(entry.retractedAt)).foregroundStyle(.secondary).lineLimit(2).column(time)
                            Text(entry.senderName).lineLimit(1).truncationMode(.tail).column(sender)
                            Text(ModerationRules.conversationLabel(entry) ?? "Direct message")
                                .lineLimit(1).truncationMode(.tail).column(conversation)
                            Text(entry.reason).lineLimit(3).column(reason)
                            OriginalText(text: entry.body).column(text)
                        }
                        .font(.callout)
                        .padding(.horizontal, 12).padding(.vertical, 8)
                        Divider()
                    }
                }
                PagedFooter(shown: "\(AdminFormat.number(list.items.count)) entries shown", hasMore: list.hasMore, moreState: list.moreState) {
                    Task { await store.loadMore() }
                }
            }
        }
    }
}

/// The original text, clamped to three lines until expanded.
private struct OriginalText: View {
    let text: String?
    @State private var expanded = false

    var body: some View {
        if let text, !text.isEmpty {
            let long = ModerationRules.isLongText(text)
            VStack(alignment: .leading, spacing: 4) {
                Text(text).lineLimit(long && !expanded ? 3 : nil).fixedSize(horizontal: false, vertical: true)
                if long {
                    Button(expanded ? "Show less" : "Show more") { expanded.toggle() }
                        .buttonStyle(.link).font(.caption)
                }
            }
        } else {
            Text("(no text)").foregroundStyle(.tertiary)
        }
    }
}
