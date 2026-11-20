import Foundation
import Observation
import OttDomain

/// My personal friend QR (F1, FR-1.17, D-175): load it, regenerate it, and the link it encodes.
///
/// The token is held in memory only. It identifies a person and grants nothing beyond "see my profile and
/// send me a friend request", but it is not written to the cache or the log either.
@MainActor
@Observable
public final class MyQrStore {
    public enum State: Equatable, Sendable {
        case idle
        case loading
        case loaded
        case failed(String)
    }

    public private(set) var state: State = .idle
    public private(set) var token: String?
    /// True while a regenerate is in flight.
    public private(set) var isRegenerating = false
    /// A regenerate that failed (the old QR still stands). Cleared by the next attempt.
    public private(set) var regenerateError: String?

    @ObservationIgnored private let qr: any FriendQrAPIPort
    /// The address the link names. Defaults to production; the composition root passes the configured one.
    @ObservationIgnored private let origin: String

    public init(qr: any FriendQrAPIPort, origin: String = InviteLink.defaultOrigin) {
        self.qr = qr; self.origin = origin
    }

    /// `https://<origin>/add/<token>`, or nil before the token has loaded.
    public var link: String? { token.map { InviteLink.friend(token: $0).url(origin: origin) } }

    public func load() async {
        guard token == nil else { return }
        state = .loading
        do {
            token = try await qr.myQr().token
            state = .loaded
        } catch {
            if Task.isCancelled { return }
            state = .failed(InviteMessages.message(error))
        }
    }

    /// A new token; the old QR and link stop working at once. On failure the old one is kept and says so.
    public func regenerate() async {
        guard !isRegenerating else { return }
        isRegenerating = true; regenerateError = nil
        defer { isRegenerating = false }
        do {
            token = try await qr.rotateMyQr().token
            state = .loaded
        } catch {
            if Task.isCancelled { return }
            regenerateError = InviteMessages.message(error)
        }
    }

    /// Forgets the token (sign-out): the next account must not see this one's QR.
    public func reset() {
        token = nil; state = .idle; isRegenerating = false; regenerateError = nil
    }
}
