import Foundation
import Observation
import OttDomain

/// A group's invite link, for its owner (F2, FR-2.12, D-176): look at it, make or regenerate it, revoke it.
///
/// **The link is shown once.** The server keeps only a hash, so after the call that made it the token exists
/// only in `revealedToken`, in memory; `load()` can say a link exists and show its terms and use count, never
/// its token. Closing the sheet (`forgetToken()`) or signing out drops it, and the owner regenerates for another.
@MainActor
@Observable
public final class GroupInviteStore {
    public enum State: Equatable, Sendable {
        case idle
        case loading
        case loaded
        case failed(String)
    }

    public let conversationId: String
    public private(set) var state: State = .idle
    /// The current link's terms and use count; nil when there is none.
    public private(set) var invite: GroupInviteDto?
    /// The token of the link made in this visit; nil once forgotten or never made here.
    public private(set) var revealedToken: String?
    public private(set) var isBusy = false
    /// A create, regenerate or revoke that failed. Cleared by the next attempt.
    public private(set) var actionError: String?

    @ObservationIgnored private let invites: any GroupInviteAPIPort
    @ObservationIgnored private let origin: String

    public init(conversationId: String, invites: any GroupInviteAPIPort, origin: String = InviteLink.defaultOrigin) {
        self.conversationId = conversationId; self.invites = invites; self.origin = origin
    }

    /// `https://<origin>/join/<token>` for the link made in this visit, else nil.
    public var link: String? { revealedToken.map { InviteLink.group(token: $0).url(origin: origin) } }

    public func load() async {
        state = .loading
        do {
            invite = try await invites.groupInvite(conversationId: conversationId).invite
            state = .loaded
        } catch {
            if Task.isCancelled { return }
            state = .failed(InviteMessages.message(error))
        }
    }

    /// Makes the link, or regenerates it: the previous one stops working at once, and nobody who joined is removed.
    public func create(_ request: CreateGroupInviteRequest = CreateGroupInviteRequest()) async {
        await run {
            let created = try await self.invites.createGroupInvite(conversationId: self.conversationId, request)
            self.revealedToken = created.token
            self.invite = created.view
            self.state = .loaded
        }
    }

    /// Revokes the link. Idempotent; people who already joined stay members.
    public func revoke() async {
        await run {
            try await self.invites.revokeGroupInvite(conversationId: self.conversationId)
            self.revealedToken = nil
            self.invite = nil
            self.state = .loaded
        }
    }

    /// The token leaves memory (sheet closed, sign-out). The link itself still works; it just is not shown again.
    public func forgetToken() { revealedToken = nil }

    private func run(_ work: @escaping () async throws -> Void) async {
        guard !isBusy else { return }
        isBusy = true; actionError = nil
        defer { isBusy = false }
        do {
            try await work()
        } catch {
            if Task.isCancelled { return }
            actionError = InviteMessages.message(error)
        }
    }
}
