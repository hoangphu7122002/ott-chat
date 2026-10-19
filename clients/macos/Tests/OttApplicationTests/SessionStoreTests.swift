import Foundation
import Testing
@testable import OttApplication
import OttDomain
import OttKernel

/// Orders what happened, so "the hook ran after the Keychain item was gone" is checkable.
private actor Log {
    private(set) var entries: [String] = []
    func add(_ entry: String) { entries.append(entry) }
}

/// Lets a test hold a fake auth call open and look at the state in the middle.
private final class Gate: @unchecked Sendable {
    private let lock = NSLock()
    private var continuation: CheckedContinuation<Void, Never>?
    private var opened = false

    func wait() async {
        await withCheckedContinuation { (next: CheckedContinuation<Void, Never>) in
            let resumeNow = lock.withLock { () -> Bool in
                if opened { return true }
                continuation = next
                return false
            }
            if resumeNow { next.resume() }
        }
    }

    func open() {
        let next = lock.withLock { () -> CheckedContinuation<Void, Never>? in
            opened = true
            defer { continuation = nil }
            return continuation
        }
        next?.resume()
    }
}

@MainActor
@Suite struct SessionStoreTests {
    private struct Rig {
        let store: SessionStore
        let auth: FakeAuth
        let tokens: FakeTokenStore
        let gateway: FakeGateway
    }

    private func makeRig(stored: AuthTokens? = nil) -> Rig {
        let auth = FakeAuth()
        let tokens = FakeTokenStore(stored)
        let gateway = FakeGateway(auth: auth, tokenStore: tokens)
        return Rig(store: SessionStore(gateway: gateway, auth: auth, tokenStore: tokens), auth: auth, tokens: tokens, gateway: gateway)
    }

    // MARK: Transition table

    @Test func onlyLegalTransitionsPass() {
        let user = AuthUser(id: "u", email: nil)
        let states: [(String, SessionState)] = [
            ("signedOut", .signedOut), ("signingIn", .signingIn), ("signedIn", .signedIn(user)),
            ("refreshing", .refreshing(user)), ("error", .error("x")),
        ]
        let legal: Set<String> = [
            "signedOut>signingIn", "signedOut>refreshing", "signedOut>signedIn",
            "signingIn>signedIn", "signingIn>error",
            "signedIn>refreshing", "signedIn>signedOut",
            "refreshing>signedIn", "refreshing>signedOut",
            "error>signingIn", "error>signedOut",
        ]
        for (fromName, from) in states {
            for (toName, to) in states {
                #expect(SessionState.isLegal(from: from, to: to) == legal.contains("\(fromName)>\(toName)"), "\(fromName) -> \(toName)")
            }
        }
    }

    @Test func illegalTransitionLeavesStateAlone() {
        let rig = makeRig()
        #expect(rig.store.transition(to: .signedIn(AuthUser(id: "u", email: nil))))  // the restore edge
        #expect(!rig.store.transition(to: .signingIn))
        #expect(rig.store.state == .signedIn(AuthUser(id: "u", email: nil)))
    }

    // MARK: Sign in

    @Test func signInWalksSigningInThenSignedIn() async throws {
        let rig = makeRig()
        let gate = Gate()
        rig.auth.onSignIn = { _, _ in
            await gate.wait()
            return makeTokens()
        }
        #expect(rig.store.state == .signedOut)

        let task = Task { await rig.store.signIn(email: "an@example.com", password: "pw") }
        #expect(await waitUntil { rig.store.state == .signingIn })
        gate.open()
        await task.value

        let user = AuthUser(id: "user-1", email: "an@example.com")
        #expect(rig.store.state == .signedIn(user))
        #expect(rig.store.user == user)
        #expect(try rig.tokens.load()?.user == user, "tokens are saved for the next launch")
        #expect(rig.gateway.installed?.user == user)
    }

    @Test func signInFailureGoesToErrorAndCanRetry() async throws {
        let rig = makeRig()
        rig.auth.onSignIn = { _, _ in throw AuthError.invalidCredentials("Invalid login credentials") }

        await rig.store.signIn(email: "e", password: "bad")

        #expect(rig.store.state == .error("Invalid login credentials"))
        #expect(try rig.tokens.load() == nil)

        rig.auth.onSignIn = { _, _ in makeTokens() }
        await rig.store.signIn(email: "e", password: "good")
        #expect(rig.store.state.isSignedIn)
    }

    @Test func dismissingTheErrorReturnsToSignedOut() async {
        let rig = makeRig()
        rig.auth.onSignIn = { _, _ in throw AuthError.transport("offline") }
        await rig.store.signIn(email: "e", password: "p")
        #expect(rig.store.state == .error("offline"))

        rig.store.dismissError()

        #expect(rig.store.state == .signedOut)
    }

    @Test func signInIsIgnoredWhenAlreadySignedIn() async {
        let rig = makeRig()
        await rig.store.signIn(email: "e", password: "p")
        rig.auth.onSignIn = { _, _ in Issue.record("must not be called"); return makeTokens() }

        await rig.store.signIn(email: "e", password: "p")

        #expect(rig.store.state.isSignedIn)
    }

    // MARK: Sign out

    @Test func signOutWipesTheKeychainThenRunsHooks() async throws {
        let rig = makeRig()
        await rig.store.signIn(email: "e", password: "p")
        let log = Log()
        let tokens = rig.tokens
        rig.store.addSignOutHook {
            await log.add(((try? tokens.load()) ?? nil) == nil ? "hook:item-gone" : "hook:item-still-there")
        }

        await rig.store.signOut()

        #expect(rig.store.state == .signedOut)
        #expect(try rig.tokens.load() == nil)
        #expect(rig.gateway.installed == nil)
        #expect(await log.entries == ["hook:item-gone"])
    }

    @Test func signOutWhenSignedOutDoesNothing() async {
        let rig = makeRig()
        let log = Log()
        rig.store.addSignOutHook { await log.add("hook") }

        await rig.store.signOut()

        #expect(await log.entries.isEmpty)
        #expect(rig.store.state == .signedOut)
    }

    // MARK: Restore

    @Test func restoreWithNothingStoredStaysSignedOut() async {
        let rig = makeRig()
        await rig.store.restore()
        #expect(rig.store.state == .signedOut)
    }

    @Test func restoreWithAFreshTokenSignsInWithoutTheNetwork() async {
        let stored = makeTokens(expiresIn: 3600)
        let rig = makeRig(stored: stored)

        await rig.store.restore()

        #expect(rig.store.state == .signedIn(stored.user))
        #expect(rig.auth.refreshCalls == 0)
        #expect(rig.gateway.installed == stored)
    }

    @Test func restoreWithAStaleTokenRefreshesFirst() async throws {
        let stored = makeTokens(expiresIn: -10)
        let rig = makeRig(stored: stored)
        let gate = Gate()
        let entered = Gate()
        rig.auth.onRefresh = { _ in
            entered.open()
            await gate.wait()
            return makeTokens(access: "access-1", refresh: "refresh-1")
        }

        let task = Task { await rig.store.restore() }
        await entered.wait()  // restore moves to .refreshing before it calls the gateway
        #expect(rig.store.state == .refreshing(stored.user))
        gate.open()
        await task.value

        #expect(rig.store.state == .signedIn(stored.user))
        #expect(try rig.tokens.load()?.accessToken == "access-1")
        #expect(rig.auth.refreshCalls == 1)
    }

    @Test func restoreWithADeadRefreshTokenWipesAndSignsOut() async throws {
        let rig = makeRig(stored: makeTokens(expiresIn: -10))
        rig.auth.onRefresh = { _ in throw AuthError.rejected(status: 400, code: "invalid_grant", message: "dead") }
        let log = Log()
        rig.store.addSignOutHook { await log.add("hook") }

        await rig.store.restore()

        #expect(await waitUntil { rig.store.state == .signedOut })
        #expect(try rig.tokens.load() == nil)
        #expect(rig.gateway.installed == nil)
        #expect(await log.entries == ["hook"], "the cache wipe runs exactly once")
    }

    @Test func restoreOfflineKeepsTheUserSignedIn() async throws {
        let stored = makeTokens(expiresIn: -10)
        let rig = makeRig(stored: stored)
        rig.auth.onRefresh = { _ in throw AuthError.transport("offline") }

        await rig.store.restore()

        #expect(await waitUntil { rig.store.state == .signedIn(stored.user) })
        #expect(try rig.tokens.load() == stored, "an offline launch must not log the user out")
    }

    // MARK: Driven by the gateway

    @Test func aRefreshInsideARequestShowsAsRefreshing() async throws {
        let rig = makeRig()
        await rig.store.signIn(email: "e", password: "p")
        let user = try #require(rig.store.user)

        rig.gateway.emit(.refreshStarted)
        #expect(await waitUntil { rig.store.state == .refreshing(user) })

        rig.gateway.emit(.refreshed(makeTokens(access: "access-1", refresh: "refresh-1")))
        #expect(await waitUntil { rig.store.state == .signedIn(user) })
    }

    @Test func aTransientRefreshFailureReturnsToSignedIn() async throws {
        let rig = makeRig()
        await rig.store.signIn(email: "e", password: "p")
        let user = try #require(rig.store.user)

        rig.gateway.emit(.refreshStarted)
        #expect(await waitUntil { rig.store.state == .refreshing(user) })
        rig.gateway.emit(.refreshFailedTransiently)

        #expect(await waitUntil { rig.store.state == .signedIn(user) })
    }

    @Test func aLostSessionSignsOutAndWipes() async throws {
        let rig = makeRig()
        await rig.store.signIn(email: "e", password: "p")
        let log = Log()
        rig.store.addSignOutHook { await log.add("hook") }

        rig.gateway.emit(.sessionLost)

        #expect(await waitUntil { rig.store.state == .signedOut })
        #expect(try rig.tokens.load() == nil)
        #expect(await log.entries == ["hook"])
    }

    @Test func eventsAfterSignOutAreIgnored() async throws {
        let rig = makeRig()
        await rig.store.signIn(email: "e", password: "p")
        await rig.store.signOut()

        rig.gateway.emit(.refreshStarted)
        rig.gateway.emit(.refreshed(makeTokens()))
        try await Task.sleep(for: .milliseconds(50))

        #expect(rig.store.state == .signedOut)
    }
}
