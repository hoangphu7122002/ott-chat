import Foundation
import OttKernel

// Pure rules of the admin Accounts screen. Mirrors clients/admin/src/modules/accounts/model/accounts.ts.

/// What the status column shows. `deleted` wins over `locked`; admin is a badge beside either.
public enum AccountState: Sendable, Hashable {
    case active
    case locked(until: Date)
    case deleted
}

public struct AccountStatus: Sendable, Hashable {
    public let state: AccountState
    public let isAdmin: Bool
}

public enum AccountAction: Sendable, Hashable {
    case lock, unlock
}

public enum AccountRules {
    /// A lock whose end is in the past is over: a screen left open past the deadline must not still say "Locked".
    public static func status(of user: AdminUserDto, now: Date) -> AccountStatus {
        if user.deleted { return AccountStatus(state: .deleted, isAdmin: user.isAdmin) }
        if let raw = user.lockedUntil, let end = OttDates.parse(raw), end > now {
            return AccountStatus(state: .locked(until: end), isAdmin: user.isAdmin)
        }
        return AccountStatus(state: .active, isAdmin: user.isAdmin)
    }

    /// Which action a row offers, or nil. Never for an admin or for the signed-in admin themself (the
    /// server answers 409; the UI does not offer it), and never for a deleted account.
    public static func action(for user: AdminUserDto, myUserId: String, now: Date) -> AccountAction? {
        if user.isAdmin || user.userId == myUserId { return nil }
        switch status(of: user, now: now).state {
        case .deleted: return nil
        case .locked: return .unlock
        case .active: return .lock
        }
    }

    /// A person with no display name is shown by email.
    public static func label(of user: AdminUserDto) -> String {
        label(displayName: user.displayName, email: user.email)
    }

    public static func label(displayName: String, email: String) -> String {
        let name = displayName.trimmingCharacters(in: .whitespacesAndNewlines)
        return name.isEmpty ? email : name
    }

    /// The search box text as the `q` parameter: trimmed, absent when empty.
    public static func searchParam(_ text: String) -> String? {
        let q = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return q.isEmpty ? nil : q
    }

    /// A blank reason is no reason: the request omits the field.
    public static func reasonParam(_ text: String) -> String? {
        let reason = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return reason.isEmpty ? nil : reason
    }
}
