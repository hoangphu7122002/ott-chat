import Foundation
import Observation
import OttDomain
import OttKernel

/// A lock or unlock waiting for Confirm / Cancel.
public struct PendingAccountAction: Sendable, Equatable {
    public let user: AdminUserDto
    public let action: AccountAction
}

public enum AccountActionState: Sendable, Equatable {
    case idle
    case working
    case failed(AccountActionFailure)
}

/// 409 -> you targeted yourself or an admin; 404 -> the account is gone; anything else is generic.
public enum AccountActionFailure: Sendable, Equatable {
    case conflict, notFound, generic

    public init(_ error: any Error) {
        switch (error as? APIError)?.serverError?.status {
        case 409: self = .conflict
        case 404: self = .notFound
        default: self = .generic
        }
    }

    public var message: String {
        switch self {
        case .conflict: "You cannot lock yourself or another admin."
        case .notFound: "This account no longer exists."
        case .generic: "Could not complete the action. Try again."
        }
    }
}

/// Every account, newest first, with search, lock / unlock and "Load more" (D-126).
@MainActor
@Observable
public final class AccountsStore {
    public static let pageSize = 50

    public let list = PagedListStore<AdminUserDto>()
    public let myUserId: String
    public private(set) var query: String?
    public private(set) var pending: PendingAccountAction?
    public private(set) var actionState: AccountActionState = .idle
    /// "Locked: Name" after a successful action.
    public private(set) var notice: String?

    @ObservationIgnored private let admin: any AdminAPIPort
    @ObservationIgnored private let time: any TimeSource

    public init(admin: any AdminAPIPort, myUserId: String, time: any TimeSource = SystemTimeSource()) {
        self.admin = admin; self.myUserId = myUserId; self.time = time
    }

    /// Loads the first page for the search text (trimmed; empty means everyone).
    public func load(search text: String = "") async {
        query = AccountRules.searchParam(text)
        await reload()
    }

    public func reload() async {
        let admin = admin
        let q = query
        await list.load { cursor in
            let page = try await admin.adminUsers(query: q, limit: Self.pageSize, cursor: cursor)
            return PageResult(items: page.items, nextCursor: page.nextCursor)
        }
    }

    public func loadMore() async { await list.loadMore() }

    /// Which action a row offers (nil for an admin, yourself, a deleted account).
    public func action(for user: AdminUserDto) -> AccountAction? {
        AccountRules.action(for: user, myUserId: myUserId, now: time.now())
    }

    /// The status badges of a row, read against the store's clock.
    public func status(of user: AdminUserDto) -> AccountStatus {
        AccountRules.status(of: user, now: time.now())
    }

    /// Opens the Confirm / Cancel dialog for a row. Refused when the row offers no action.
    public func request(_ user: AdminUserDto) {
        guard actionState != .working, let action = action(for: user) else { return }
        notice = nil
        actionState = .idle
        pending = PendingAccountAction(user: user, action: action)
    }

    /// Cancel. Ignored while the request is in flight.
    public func cancel() {
        guard actionState != .working else { return }
        pending = nil
        actionState = .idle
    }

    /// Confirm. A lock may carry a reason; blank means none. On success the loaded pages are re-read
    /// so the row shows its new status; on failure the dialog stays with the message.
    public func confirm(reason: String = "") async {
        guard let pending, actionState != .working else { return }
        actionState = .working
        do {
            switch pending.action {
            case .lock: try await admin.lockUser(userId: pending.user.userId, reason: AccountRules.reasonParam(reason))
            case .unlock: try await admin.unlockUser(userId: pending.user.userId)
            }
        } catch {
            actionState = .failed(AccountActionFailure(error))
            return
        }
        notice = "\(pending.action == .lock ? "Locked" : "Unlocked"): \(AccountRules.label(of: pending.user))"
        self.pending = nil
        actionState = .idle
        await list.refresh()
    }
}
