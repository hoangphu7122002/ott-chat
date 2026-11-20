import Foundation
import Observation
import OttDomain

/// "Open a link" (F1 and F2): what a person pasted, read as a friend QR link or a group invite, and carried
/// out through the existing flows. macOS has no camera scanner, so a pasted link is how a QR is opened.
///
/// - A **friend** link resolves to the person's profile (`GET /users/by-qr/:token`); *Add friend* is then the
///   ordinary `POST /friend-requests`, so a block, the rate limit and "already asked" are that flow's.
/// - A **group** link asks before joining: opening a link never puts anybody in a group.
///
/// Every failure is one sentence (`InviteMessages`); the server's single 404 for an unusable link reads the same here.
@MainActor
@Observable
public final class OpenLinkStore {
    public enum State: Equatable, Sendable {
        case idle
        case resolving
        /// A friend link resolved: the profile, and where the friend request stands.
        case person(UserProfileDto, Request)
        /// A group link is waiting for a decision.
        case groupConfirm
        case joining
        case joined(conversationId: String)
        case failed(String)
    }

    public enum Request: Equatable, Sendable {
        case none
        case sending
        case sent(FriendRequestStatus)
        case failed(String)
    }

    public private(set) var state: State = .idle
    /// The token of the group link waiting for a decision. Memory only.
    @ObservationIgnored private var pendingGroupToken: String?

    @ObservationIgnored private let qr: any FriendQrAPIPort
    @ObservationIgnored private let people: any PeopleAPIPort
    @ObservationIgnored private let invites: any GroupInviteAPIPort
    @ObservationIgnored private let myUserId: String

    public init(qr: any FriendQrAPIPort, people: any PeopleAPIPort, invites: any GroupInviteAPIPort, myUserId: String) {
        self.qr = qr; self.people = people; self.invites = invites; self.myUserId = myUserId
    }

    /// Reads `pasted` and acts: a friend link is looked up, a group link waits for `joinGroup()`.
    public func open(_ pasted: String) async {
        guard let link = InviteLink.parse(pasted) else {
            state = .failed(InviteMessages.notALink)
            return
        }
        pendingGroupToken = nil
        switch link {
        case let .friend(token):
            state = .resolving
            do {
                let profile = try await qr.userByQr(token: token)
                state = .person(profile, requestState(for: profile))
            } catch {
                if Task.isCancelled { return }
                state = .failed(InviteMessages.message(error))
            }
        case let .group(token):
            pendingGroupToken = token
            state = .groupConfirm
        }
    }

    /// The friend request after a scan is the ordinary one: idempotent per pair, and it accepts one they sent first.
    public func addFriend() async {
        guard case let .person(profile, request) = state, profile.id != myUserId else { return }
        switch request {
        case .sending, .sent: return // already asked (or friends): the server is idempotent, but there is nothing to ask again
        case .none, .failed: break
        }
        state = .person(profile, .sending)
        do {
            let sent = try await people.sendFriendRequest(userId: profile.id)
            state = .person(profile, .sent(sent.status))
        } catch {
            if Task.isCancelled { return }
            state = .person(profile, .failed(InviteMessages.message(error)))
        }
    }

    /// Joins the group the pasted link names. Only from `.groupConfirm`.
    public func joinGroup() async {
        guard case .groupConfirm = state, let token = pendingGroupToken else { return }
        state = .joining
        do {
            let joined = try await invites.joinGroup(token: token)
            pendingGroupToken = nil
            state = .joined(conversationId: joined.conversationId)
        } catch {
            if Task.isCancelled { return }
            pendingGroupToken = nil
            state = .failed(InviteMessages.message(error))
        }
    }

    /// Back to an empty box, forgetting any token.
    public func reset() {
        pendingGroupToken = nil
        state = .idle
    }

    private func requestState(for profile: UserProfileDto) -> Request {
        switch profile.friendship {
        case .outgoing: .sent(.pending)
        case .friends: .sent(.accepted)
        default: .none
        }
    }

    /// Whether the profile on screen is the signed-in user's own (scanning my own QR).
    public var isOwnProfile: Bool {
        if case let .person(profile, _) = state { profile.id == myUserId } else { false }
    }
}
