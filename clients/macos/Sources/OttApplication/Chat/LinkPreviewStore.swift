import Foundation
import Observation
import OttDomain

/// Lazy link-preview lookups for the thread. One lookup per URL for the life of the store: the answer
/// is cached, including "no card" (nil) and failures, which are not retried within a session.
@MainActor
@Observable
public final class LinkPreviewStore {
    public enum Entry: Equatable, Sendable {
        case loading
        case card(LinkPreviewDto)
        case none
    }

    public private(set) var entries: [String: Entry] = [:]
    @ObservationIgnored private let port: any LinkPreviewAPIPort

    public init(port: any LinkPreviewAPIPort) { self.port = port }

    /// The card to draw, nil while loading or when there is none.
    public func card(for url: String) -> LinkPreviewDto? {
        if case let .card(dto) = entries[url] { return dto }
        return nil
    }

    /// Looks `url` up unless it is already known or in flight.
    public func load(_ url: String) async {
        guard entries[url] == nil else { return }
        entries[url] = .loading
        do {
            if let preview = try await port.linkPreview(url: url) {
                entries[url] = .card(preview)
            } else {
                entries[url] = Entry.none
            }
        } catch {
            entries[url] = Entry.none
        }
    }

    public func reset() { entries = [:] }
}
