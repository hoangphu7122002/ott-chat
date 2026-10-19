import Foundation
import Observation
import OttDomain
import OttKernel

/// Tunables shared by the session store and the gateway adapter.
public enum SessionPolicy {
    /// Refresh this long before the access token expires, so most calls never see a 401.
    public static let refreshLeeway: TimeInterval = 30
}

/// The session, as an explicit enum (plan L10). Impossible states cannot be built.
public enum SessionState: Sendable, Equatable {
    case signedOut
    case signingIn
    case signedIn(AuthUser)
    /// A token refresh is in flight; the user is still known, so the UI keeps showing them.
    case refreshing(AuthUser)
    case error(String)

    public var user: AuthUser? {
        switch self {
        case let .signedIn(user), let .refreshing(user): user
        default: nil
        }
    }

    public var isSignedIn: Bool { user != nil }

    /// The legal edges. Anything else is refused and the state stays put.
    ///
    ///     signedOut -> signingIn | refreshing (restore) | signedIn (restore)
    ///     signingIn -> signedIn | error
    ///     signedIn  -> refreshing | signedOut
    ///     refreshing-> signedIn | signedOut
    ///     error     -> signingIn | signedOut
    public static func isLegal(from: SessionState, to: SessionState) -> Bool {
        switch (from, to) {
        case (.signedOut, .signingIn), (.signedOut, .refreshing), (.signedOut, .signedIn): true
        case (.signingIn, .signedIn), (.signingIn, .error): true
        case (.signedIn, .refreshing), (.signedIn, .signedOut): true
        case (.refreshing, .signedIn), (.refreshing, .signedOut): true
        case (.error, .signingIn), (.error, .signedOut): true
        default: false
        }
    }
}

/// Owns sign-in, sign-out and restore. `@Observable` comes from the Swift standard library
/// (module `Observation`), so OttCore stays free of AppKit and SwiftUI.
@MainActor
@Observable
public final class SessionStore {
    public private(set) var state: SessionState = .signedOut
    /// Set when the token store refused a write (the session still works this launch, but would
    /// not survive a restart). Non-secret text; cleared by the next successful refresh or sign-in.
    public private(set) var persistenceError: String?

    @ObservationIgnored private let gateway: any SessionGatewayPort
    @ObservationIgnored private let auth: any AuthPort
    @ObservationIgnored private let tokenStore: any TokenStorePort
    @ObservationIgnored private let time: any TimeSource
    @ObservationIgnored private var signOutHooks: [@MainActor () async -> Void] = []
    @ObservationIgnored private var wiping = false
    /// `restore()` moves to `.refreshing` itself, so the `refreshStarted` its own refresh announces is
    /// already accounted for. Events arrive on another task, so without this a late one lands after
    /// `restore()` returned and flips `signedIn` back to `refreshing` until the `refreshed` follows.
    @ObservationIgnored private var restoreRefreshStarts = 0
    @ObservationIgnored private var eventTask: Task<Void, Never>?

    public init(gateway: any SessionGatewayPort, auth: any AuthPort, tokenStore: any TokenStorePort, time: any TimeSource = SystemTimeSource()) {
        self.gateway = gateway; self.auth = auth; self.tokenStore = tokenStore; self.time = time
        let events = gateway.events
        eventTask = Task { [weak self] in
            for await event in events {
                guard let self else { return }
                await self.handle(event)
            }
        }
    }

    deinit { eventTask?.cancel() }

    /// Runs on sign-out (and on a lost session), after the Keychain item is gone and before the
    /// state becomes `signedOut`. M2 registers the SQLite cache wipe here.
    public func addSignOutHook(_ hook: @escaping @MainActor () async -> Void) {
        signOutHooks.append(hook)
    }

    public var user: AuthUser? { state.user }

    // MARK: - Actions

    public func signIn(email: String, password: String) async {
        guard transition(to: .signingIn) else { return }
        do {
            let tokens = try await auth.signIn(email: email, password: password)
            // Install first: it bumps the gateway's session generation, so a refresh still pending
            // for the previous session cannot save its tokens over these.
            await gateway.setTokens(tokens)
            do { try tokenStore.save(tokens); persistenceError = nil } catch { persistenceError = error.localizedDescription }
            transition(to: .signedIn(tokens.user))
        } catch {
            transition(to: .error(Self.message(for: error)))
        }
    }

    /// Wipes the Keychain item, the in-memory tokens, then runs the hooks. Safe to call twice.
    public func signOut() async {
        switch state {
        case .signedIn, .refreshing, .error: break
        case .signedOut, .signingIn: return
        }
        await wipeSession()
    }

    /// On launch: reads the Keychain. No item stays `signedOut`. A stale access token is
    /// refreshed first; a dead refresh token ends in `signedOut` with the item wiped; a
    /// transient failure (offline) keeps the user signed in so cached data still shows.
    public func restore() async {
        guard case .signedOut = state else { return }
        let stored: AuthTokens?
        do { stored = try tokenStore.load() } catch { return }
        guard let stored else { return }

        await gateway.setTokens(stored)
        if stored.expires(within: SessionPolicy.refreshLeeway, now: time.now()) {
            guard transition(to: .refreshing(stored.user)) else { return }
            restoreRefreshStarts += 1
            do {
                let fresh = try await gateway.refreshNow()
                transition(to: .signedIn(fresh.user))
            } catch APIError.sessionExpired {
                // The client already wiped the item and told us via `.sessionLost`.
                if state.isSignedIn { await wipeSession() }
            } catch {
                transition(to: .signedIn(stored.user))
            }
        } else {
            transition(to: .signedIn(stored.user))
        }
    }

    /// Leaves `error` for `signedOut` (the UI's "dismiss").
    public func dismissError() {
        if case .error = state { transition(to: .signedOut) }
    }

    // MARK: - Internals

    func handle(_ event: SessionEvent) async {
        switch event {
        case .refreshStarted:
            if restoreRefreshStarts > 0 { restoreRefreshStarts -= 1; return }
            if case let .signedIn(user) = state { transition(to: .refreshing(user)) }
        case let .refreshed(tokens):
            persistenceError = nil
            if case .refreshing = state { transition(to: .signedIn(tokens.user)) }
        case let .persistenceFailed(message):
            persistenceError = message
        case .refreshFailedTransiently:
            if case let .refreshing(user) = state { transition(to: .signedIn(user)) }
        case .sessionLost:
            if state.isSignedIn { await wipeSession() }
        }
    }

    private func wipeSession() async {
        guard !wiping else { return }
        wiping = true
        defer { wiping = false }
        await gateway.setTokens(nil)
        do { try tokenStore.clear() } catch { persistenceError = error.localizedDescription }
        for hook in signOutHooks { await hook() }
        transition(to: .signedOut)
    }

    @discardableResult
    func transition(to next: SessionState) -> Bool {
        guard SessionState.isLegal(from: state, to: next) else { return false }
        state = next
        return true
    }

    private static func message(for error: any Error) -> String {
        (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
    }
}
