import Foundation
import Observation
import OttDomain

/// The shared-media panel of one conversation (FR-5.15, D-123, D-170): a tab each for
/// Photos/Videos, Files and Links, read backwards by `seq` with a cursor, never an offset.
/// The server applies membership and the `joinedAtSeq` floor and leaves retracted messages out.
@MainActor
@Observable
public final class SharedMediaStore: Identifiable {
    public enum Tab: CaseIterable, Sendable, Hashable {
        case media, files, links

        public var title: String {
            switch self {
            case .media: "Photos/Videos"
            case .files: "Files"
            case .links: "Links"
            }
        }

        /// Photos/Videos is two server kinds drawn as one list.
        var kinds: [MediaGalleryKind] {
            switch self {
            case .media: [.image, .video]
            case .files: [.document]
            case .links: [.link]
            }
        }
    }

    public enum State: Equatable, Sendable {
        case idle, loading, loaded
        case failed(String)
    }

    private struct Stream {
        var items: [MessageDto] = []
        /// `nil` before the first page; then the cursor for the next, older page (`nil` once exhausted).
        var cursor: Int?
        var started = false
        var done: Bool { started && cursor == nil }
    }

    public private(set) var tab: Tab = .media
    public private(set) var state: State = .idle
    public let conversationId: String
    public nonisolated var id: String { conversationId }

    @ObservationIgnored private let chat: any ChatAPIPort
    @ObservationIgnored private var streams: [Tab: [MediaGalleryKind: Stream]] = [:]
    @ObservationIgnored private let pageSize = 30

    public init(conversationId: String, chat: any ChatAPIPort) {
        self.conversationId = conversationId; self.chat = chat
    }

    /// The newest first, merged across the tab's kinds.
    public var items: [MessageDto] {
        (streams[tab] ?? [:]).values.flatMap(\.items).sorted { $0.seq > $1.seq }
    }

    public var isExhausted: Bool {
        tab.kinds.allSatisfy { streams[tab]?[$0]?.done ?? false }
    }

    public func select(_ next: Tab) async {
        tab = next
        if !tab.kinds.contains(where: { streams[tab]?[$0]?.started ?? false }) { await loadMore() } else { state = .loaded }
    }

    /// The next page of every kind in the tab that has more. Safe to call again after a failure.
    public func loadMore() async {
        if state == .loading { return }
        let current = tab
        state = .loading
        do {
            for kind in current.kinds {
                var stream = streams[current]?[kind] ?? Stream()
                if stream.done { continue }
                let page = try await chat.mediaGallery(conversationId: conversationId, kind: kind, beforeSeq: stream.cursor, limit: pageSize)
                stream.items += page.items
                stream.cursor = page.nextBeforeSeq
                stream.started = true
                streams[current, default: [:]][kind] = stream
            }
            state = .loaded
        } catch {
            if Task.isCancelled { state = .idle; return }
            state = .failed((error as? LocalizedError)?.errorDescription ?? error.localizedDescription)
        }
    }
}
