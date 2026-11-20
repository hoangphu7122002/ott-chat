import OttApplication
import OttDomain
import SwiftUI

/// The shared-media panel (FR-5.15): Photos/Videos, Files and Links of one conversation.
/// The store reads the server's gallery route, so membership, the `joinedAtSeq` floor and
/// retracted messages are the server's rules and nothing here re-checks them.
struct SharedMediaView: View {
    let store: SharedMediaStore
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("Shared in this conversation").font(.headline)
                Spacer()
                Button("Done") { dismiss() }.buttonStyle(LinkButtonStyle())
            }
            .padding(.horizontal, 16).padding(.vertical, 10)
            tabs
            Divider()
            ScrollView { content.padding(16) }
        }
        .frame(width: 440, height: 520)
        .task { if store.state == .idle { await store.select(.media) } }
    }

    private var tabs: some View {
        HStack(spacing: 0) {
            ForEach(SharedMediaStore.Tab.allCases, id: \.self) { tab in
                Button { Task { await store.select(tab) } } label: {
                    Text(tab.title)
                        .font(.callout.weight(store.tab == tab ? .semibold : .regular))
                        .foregroundStyle(store.tab == tab ? Color.accentColor : .secondary)
                        .frame(maxWidth: .infinity).padding(.vertical, 8)
                        .overlay(alignment: .bottom) {
                            Rectangle().fill(store.tab == tab ? Color.accentColor : .clear).frame(height: 2)
                        }
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(store.tab == tab ? .isSelected : [])
                .accessibilityIdentifier("shared-tab-\(tab.title)")
            }
        }
    }

    @ViewBuilder private var content: some View {
        let items = store.items
        VStack(alignment: .leading, spacing: 10) {
            ForEach(items) { message in row(message) }

            switch store.state {
            case .idle, .loading:
                HStack { Spinner(size: .small); Text("Loading").font(.caption).foregroundStyle(.secondary) }
                    .frame(maxWidth: .infinity)
            case let .failed(message):
                VStack(spacing: 6) {
                    Text("Could not load what was shared.").font(.callout)
                    Text(message).font(.caption).foregroundStyle(.red).lineLimit(2)
                    Button("Try again") { Task { await store.loadMore() } }.buttonStyle(LinkButtonStyle())
                }.frame(maxWidth: .infinity)
            case .loaded:
                if items.isEmpty {
                    Text(emptyText).font(.callout).foregroundStyle(.secondary).frame(maxWidth: .infinity).padding(.top, 40)
                } else if !store.isExhausted {
                    Button("Load more") { Task { await store.loadMore() } }
                        .buttonStyle(LinkButtonStyle()).frame(maxWidth: .infinity)
                }
            }
        }
    }

    private var emptyText: String {
        switch store.tab {
        case .media: "No photos or videos shared yet."
        case .files: "No files shared yet."
        case .links: "No links shared yet."
        }
    }

    @ViewBuilder private func row(_ message: MessageDto) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            if store.tab == .links {
                ForEach(ConversationDisplay.links(in: message.body), id: \.self) { url in
                    if let target = URL(string: url) {
                        Link(url, destination: target).font(.callout).lineLimit(2)
                    } else {
                        Text(url).font(.callout).lineLimit(2)
                    }
                }
            } else if let media = message.media {
                MediaChip(media: media, isMine: false)
            }
            Text(ConversationDisplay.dayLabel(message.createdAt)).font(.caption2).foregroundStyle(.tertiary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}
