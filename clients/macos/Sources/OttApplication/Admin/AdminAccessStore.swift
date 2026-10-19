import Foundation
import Observation
import OttDomain
import OttKernel

/// The admin guard (plan §2b A1): after sign-in, `GET /admin/me`. 403 means signed in but not an admin.
public enum AdminAccessState: Sendable, Equatable {
    case idle
    case checking
    case admin(AdminMeDto)
    /// `/admin/me` answered 403.
    case notAdmin
    /// The check could not be answered (network, 5xx). Retry or sign out.
    case failed(String)
}

@MainActor
@Observable
public final class AdminAccessStore {
    public private(set) var state: AdminAccessState = .idle
    /// Present only while `state == .admin`.
    public private(set) var workspace: AdminWorkspace?

    @ObservationIgnored private let admin: any AdminAPIPort
    @ObservationIgnored private let time: any TimeSource
    @ObservationIgnored private var generation = 0

    public init(admin: any AdminAPIPort, time: any TimeSource = SystemTimeSource()) {
        self.admin = admin; self.time = time
    }

    public func check() async {
        if case .checking = state { return }
        generation += 1
        let mine = generation
        state = .checking
        workspace = nil
        do {
            let me = try await admin.adminMe()
            guard mine == generation else { return }
            workspace = AdminWorkspace(admin: admin, me: me, time: time)
            state = .admin(me)
        } catch {
            guard mine == generation else { return }
            if let api = error as? APIError, api.serverError?.status == 403 {
                state = .notAdmin
            } else {
                state = .failed((error as? LocalizedError)?.errorDescription ?? error.localizedDescription)
            }
        }
    }

    /// Back to the start (sign-out): forgets the guard result and drops every store.
    public func reset() {
        generation += 1
        state = .idle
        workspace = nil
    }
}

/// The four sidebar sections.
public enum AdminSection: String, Sendable, CaseIterable, Identifiable {
    case dashboard, users, accounts, moderation
    public var id: String { rawValue }
    public var title: String {
        switch self {
        case .dashboard: "Dashboard"
        case .users: "Users"
        case .accounts: "Accounts"
        case .moderation: "Moderation"
        }
    }
}

/// Everything an admin session owns, created once the guard has passed.
@MainActor
public final class AdminWorkspace {
    public let me: AdminMeDto
    public let dashboard: DashboardStore
    public let users: UserActivityStore
    public let accounts: AccountsStore
    public let moderation: ModerationStore

    public init(admin: any AdminAPIPort, me: AdminMeDto, time: any TimeSource = SystemTimeSource()) {
        self.me = me
        dashboard = DashboardStore(admin: admin, time: time)
        users = UserActivityStore(admin: admin, time: time)
        accounts = AccountsStore(admin: admin, myUserId: me.userId, time: time)
        moderation = ModerationStore(admin: admin)
    }
}
