import SwiftUI
import OttApplication

/// Sign-in, then the admin guard, then the shell. Each step is a case of a store's state enum.
public struct AdminRootView: View {
    let session: SessionStore
    let access: AdminAccessStore

    public init(session: SessionStore, access: AdminAccessStore) {
        self.session = session; self.access = access
    }

    public var body: some View {
        Group {
            switch session.state {
            case .signedOut, .signingIn, .error:
                SignInView(session: session)
            case .signedIn, .refreshing:
                guarded
            }
        }
        // Runs when the signed-in user changes: check the guard for a new user, forget it on sign-out.
        .task(id: session.user?.id) {
            if session.user != nil { await access.check() } else { access.reset() }
        }
    }

    @ViewBuilder
    private var guarded: some View {
        switch access.state {
        case .idle, .checking:
            CheckingAccessView()
        case .notAdmin:
            NotAdminView(onSignOut: signOut)
        case let .failed(message):
            GuardErrorView(message: message, onRetry: { Task { await access.check() } }, onSignOut: signOut)
        case .admin:
            if let workspace = access.workspace {
                AdminShellView(workspace: workspace, onSignOut: signOut)
            } else {
                CheckingAccessView()
            }
        }
    }

    private func signOut() { Task { await session.signOut() } }
}
