import AppKit
import Foundation
import OttAdminUI
import OttApplication
import OttDomain
import OttKernel
import SwiftUI

// L7: every admin view state renders to clients/macos/build/snapshots/admin-*.png with fake ports.
// Run from clients/macos:  swift run AdminSnapshotTool [output-dir]

@MainActor
func makeWorkspace(_ port: FakeAdmin) -> AdminWorkspace {
    AdminWorkspace(admin: port, me: Fixtures.me, time: ManualTimeSource(Fixtures.now))
}

@MainActor
func shell(_ workspace: AdminWorkspace, _ section: AdminSection) -> some View {
    AdminShellView(workspace: workspace, initialSection: section, onSignOut: {})
}

let windowSize = CGSize(width: 1180, height: 760)
let tallSize = CGSize(width: 1180, height: 1080)
let smallSize = CGSize(width: 1000, height: 640)

@MainActor
func run() async {
    if let argument = CommandLine.arguments.dropFirst().first {
        Renderer.outputDirectory = URL(fileURLWithPath: argument, isDirectory: true)
    }
    Renderer.prepare()

    // MARK: Before the admin: sign-in and guard

    let blank = makeSession()
    await Renderer.snapshot("signin", size: smallSize, SignInView(session: blank))

    await Renderer.snapshot("signin-filled", size: smallSize, SignInView(session: blank, initialEmail: "linh.tran@phufamily.vn", initialPassword: "secret"))

    let wrong = FakeAuth()
    wrong.onSignIn = { throw AuthError.invalidCredentials("Could not sign in. Check the email and password.") }
    let failedSession = makeSession(wrong)
    await failedSession.signIn(email: "linh.tran@phufamily.vn", password: "nope")
    await Renderer.snapshot("signin-error", size: smallSize, SignInView(session: failedSession, initialEmail: "linh.tran@phufamily.vn", initialPassword: "nope"))

    let slow = FakeAuth()
    slow.onSignIn = { try await hang(AuthTokens.self) }
    let signingIn = makeSession(slow)
    Task { await signingIn.signIn(email: "linh.tran@phufamily.vn", password: "secret") }
    await Renderer.settle(0.1)
    await Renderer.snapshot("signin-submitting", size: smallSize, SignInView(session: signingIn, initialEmail: "linh.tran@phufamily.vn", initialPassword: "secret"))

    await Renderer.snapshot("guard-checking", size: smallSize, CheckingAccessView())

    // Signed in as a non-admin: the root view shows the 403 screen.
    let signedIn = makeSession()
    await signedIn.signIn(email: "bao@example.com", password: "secret")
    let forbidden = FakeAdmin()
    forbidden.me = { throw serverFailure(403, "Forbidden") }
    let notAdmin = AdminAccessStore(admin: forbidden, time: ManualTimeSource(Fixtures.now))
    await notAdmin.check()
    await Renderer.snapshot("guard-not-admin", size: smallSize, AdminRootView(session: signedIn, access: notAdmin))

    let offline = FakeAdmin()
    offline.me = { throw APIError.transport("The network connection was lost.") }
    let failedGuard = AdminAccessStore(admin: offline, time: ManualTimeSource(Fixtures.now))
    await failedGuard.check()
    await Renderer.snapshot("guard-error", size: smallSize, AdminRootView(session: signedIn, access: failedGuard))

    await Renderer.snapshot("config-error", size: smallSize, ConfigErrorView(message: "OTT_SUPABASE_ANON_KEY is not set."))

    // MARK: Dashboard

    let dashboard = makeWorkspace(FakeAdmin())
    await dashboard.dashboard.load()
    await Renderer.snapshot("dashboard", size: tallSize, shell(dashboard, .dashboard))

    let week = makeWorkspace(FakeAdmin())
    await week.dashboard.select(.days7)
    await Renderer.snapshot("dashboard-7d", size: tallSize, shell(week, .dashboard))

    let quarter = makeWorkspace(FakeAdmin())
    await quarter.dashboard.select(.days90)
    await Renderer.snapshot("dashboard-90d", size: tallSize, shell(quarter, .dashboard))

    let loadingPort = FakeAdmin()
    loadingPort.messages = { try await hang() }
    loadingPort.dau = { try await hang() }
    loadingPort.registrations = { try await hang() }
    loadingPort.byKindResult = { try await hang() }
    loadingPort.reactionsResult = { try await hang() }
    loadingPort.topGroupsResult = { try await hang() }
    let dashboardLoading = makeWorkspace(loadingPort)
    Task { await dashboardLoading.dashboard.load() }
    await Renderer.settle(0.1)
    await Renderer.snapshot("dashboard-loading", size: windowSize, shell(dashboardLoading, .dashboard))

    let brokenPort = FakeAdmin()
    brokenPort.messages = { throw serverFailure(500, "boom") }
    brokenPort.byKindResult = { throw APIError.transport("offline") }
    brokenPort.topGroupsResult = { throw serverFailure(503, "unavailable") }
    let dashboardError = makeWorkspace(brokenPort)
    await dashboardError.dashboard.load()
    await Renderer.snapshot("dashboard-error", size: tallSize, shell(dashboardError, .dashboard))

    let quietPort = FakeAdmin()
    quietPort.messages = { Fixtures.zeroSeries(days: 60) }
    quietPort.dau = { DailySeriesDto(points: []) }
    quietPort.registrations = { Fixtures.zeroSeries(days: 60) }
    quietPort.byKindResult = { ByKindDto(kinds: []) }
    quietPort.reactionsResult = { ReactionsDto(reactions: []) }
    quietPort.topGroupsResult = { TopGroupsDto(groups: []) }
    let dashboardEmpty = makeWorkspace(quietPort)
    await dashboardEmpty.dashboard.load()
    await Renderer.snapshot("dashboard-empty", size: tallSize, shell(dashboardEmpty, .dashboard))

    // MARK: Users

    let users = makeWorkspace(FakeAdmin())
    await users.users.load()
    await Renderer.snapshot("users", size: windowSize, shell(users, .users))

    let usersMore = makeWorkspace(FakeAdmin())
    await usersMore.users.load()
    await usersMore.users.loadMore()
    await Renderer.snapshot("users-all-loaded", size: tallSize, shell(usersMore, .users))

    let usersLoadingPort = FakeAdmin()
    usersLoadingPort.byUser = { _ in try await hang() }
    let usersLoading = makeWorkspace(usersLoadingPort)
    Task { await usersLoading.users.load() }
    await Renderer.settle(0.1)
    await Renderer.snapshot("users-loading", size: windowSize, shell(usersLoading, .users))

    let usersEmptyPort = FakeAdmin()
    usersEmptyPort.byUser = { _ in AdminUserActivityPageDto(items: [], nextCursor: nil) }
    let usersEmpty = makeWorkspace(usersEmptyPort)
    await usersEmpty.users.load()
    await Renderer.snapshot("users-empty", size: windowSize, shell(usersEmpty, .users))

    let usersErrorPort = FakeAdmin()
    usersErrorPort.byUser = { _ in throw serverFailure(500, "Internal error") }
    let usersError = makeWorkspace(usersErrorPort)
    await usersError.users.load()
    await Renderer.snapshot("users-error", size: windowSize, shell(usersError, .users))

    let usersMoreFailPort = FakeAdmin()
    usersMoreFailPort.byUser = { cursor in
        if cursor != nil { throw APIError.transport("offline") }
        return Fixtures.activityPage(cursor: nil)
    }
    let usersMoreFail = makeWorkspace(usersMoreFailPort)
    await usersMoreFail.users.load()
    await usersMoreFail.users.loadMore()
    await Renderer.snapshot("users-load-more-failed", size: windowSize, shell(usersMoreFail, .users))

    let usersMoreBusyPort = FakeAdmin()
    usersMoreBusyPort.byUser = { cursor in
        if cursor != nil { return try await hang() }
        return Fixtures.activityPage(cursor: nil)
    }
    let usersMoreBusy = makeWorkspace(usersMoreBusyPort)
    await usersMoreBusy.users.load()
    Task { await usersMoreBusy.users.loadMore() }
    await Renderer.settle(0.1)
    await Renderer.snapshot("users-loading-more", size: windowSize, shell(usersMoreBusy, .users))

    // MARK: Accounts

    let accounts = makeWorkspace(FakeAdmin())
    await accounts.accounts.load()
    await Renderer.snapshot("accounts", size: tallSize, shell(accounts, .accounts))

    let accountsLock = makeWorkspace(FakeAdmin())
    await accountsLock.accounts.load()
    if let lan = accountsLock.accounts.list.items.first(where: { $0.userId == "u1" }) { accountsLock.accounts.request(lan) }
    await Renderer.snapshot("accounts-lock-dialog", size: windowSize, shell(accountsLock, .accounts))

    let accountsUnlock = makeWorkspace(FakeAdmin())
    await accountsUnlock.accounts.load()
    if let minh = accountsUnlock.accounts.list.items.first(where: { $0.userId == "u2" }) { accountsUnlock.accounts.request(minh) }
    await Renderer.snapshot("accounts-unlock-dialog", size: windowSize, shell(accountsUnlock, .accounts))

    let conflictPort = FakeAdmin()
    conflictPort.lock = { _, _ in throw serverFailure(409, "Conflict") }
    let accountsConflict = makeWorkspace(conflictPort)
    await accountsConflict.accounts.load()
    if let lan = accountsConflict.accounts.list.items.first(where: { $0.userId == "u1" }) { accountsConflict.accounts.request(lan) }
    await accountsConflict.accounts.confirm(reason: "spam")
    await Renderer.snapshot("accounts-lock-conflict-409", size: windowSize, shell(accountsConflict, .accounts))

    let workingPort = FakeAdmin()
    workingPort.lock = { _, _ in try await hang(Void.self) }
    let accountsWorking = makeWorkspace(workingPort)
    await accountsWorking.accounts.load()
    if let lan = accountsWorking.accounts.list.items.first(where: { $0.userId == "u1" }) { accountsWorking.accounts.request(lan) }
    Task { await accountsWorking.accounts.confirm(reason: "spam") }
    await Renderer.settle(0.1)
    await Renderer.snapshot("accounts-lock-working", size: windowSize, shell(accountsWorking, .accounts))

    let accountsDone = makeWorkspace(FakeAdmin())
    await accountsDone.accounts.load()
    if let lan = accountsDone.accounts.list.items.first(where: { $0.userId == "u1" }) { accountsDone.accounts.request(lan) }
    await accountsDone.accounts.confirm(reason: "")
    await Renderer.snapshot("accounts-locked-notice", size: windowSize, shell(accountsDone, .accounts))

    let accountsLoadingPort = FakeAdmin()
    accountsLoadingPort.users = { _, _ in try await hang() }
    let accountsLoading = makeWorkspace(accountsLoadingPort)
    Task { await accountsLoading.accounts.load() }
    await Renderer.settle(0.1)
    await Renderer.snapshot("accounts-loading", size: windowSize, shell(accountsLoading, .accounts))

    let accountsEmptyPort = FakeAdmin()
    accountsEmptyPort.users = { _, _ in AdminUserPageDto(items: [], nextCursor: nil) }
    let accountsEmpty = makeWorkspace(accountsEmptyPort)
    await accountsEmpty.accounts.load(search: "zzz")
    await Renderer.snapshot("accounts-empty", size: windowSize, shell(accountsEmpty, .accounts))

    let accountsErrorPort = FakeAdmin()
    accountsErrorPort.users = { _, _ in throw serverFailure(500, "Internal error") }
    let accountsError = makeWorkspace(accountsErrorPort)
    await accountsError.accounts.load()
    await Renderer.snapshot("accounts-error", size: windowSize, shell(accountsError, .accounts))

    // MARK: Moderation

    let moderation = makeWorkspace(FakeAdmin())
    await moderation.moderation.load()
    await Renderer.snapshot("moderation", size: tallSize, shell(moderation, .moderation))

    let moderationLoadingPort = FakeAdmin()
    moderationLoadingPort.moderation = { _ in try await hang() }
    let moderationLoading = makeWorkspace(moderationLoadingPort)
    Task { await moderationLoading.moderation.load() }
    await Renderer.settle(0.1)
    await Renderer.snapshot("moderation-loading", size: windowSize, shell(moderationLoading, .moderation))

    let moderationEmptyPort = FakeAdmin()
    moderationEmptyPort.moderation = { _ in ModerationPageDto(items: [], nextCursor: nil) }
    let moderationEmpty = makeWorkspace(moderationEmptyPort)
    await moderationEmpty.moderation.load()
    await Renderer.snapshot("moderation-empty", size: windowSize, shell(moderationEmpty, .moderation))

    let moderationErrorPort = FakeAdmin()
    moderationErrorPort.moderation = { _ in throw serverFailure(500, "Internal error") }
    let moderationError = makeWorkspace(moderationErrorPort)
    await moderationError.moderation.load()
    await Renderer.snapshot("moderation-error", size: windowSize, shell(moderationError, .moderation))

    print("done: \(Renderer.written.count) snapshots in \(Renderer.outputDirectory.path)")
}

await run()
exit(0)
