import Observation
import OttApplication

/// Form state for the sign-in screen. The session itself lives in `SessionStore` (L10); this
/// only owns what the user has typed and derives what the buttons do from the session state.
@MainActor
@Observable
final class SignInViewModel {
    var email = "" { didSet { clearErrorOnEdit() } }
    var password = "" { didSet { clearErrorOnEdit() } }

    private let session: SessionStore

    init(session: SessionStore) { self.session = session }

    var isSigningIn: Bool { if case .signingIn = session.state { true } else { false } }

    var errorMessage: String? { if case let .error(message) = session.state { message } else { nil } }

    var canSubmit: Bool {
        !isSigningIn && !email.trimmingCharacters(in: .whitespaces).isEmpty && !password.isEmpty
    }

    func submit() async {
        guard canSubmit else { return }
        await session.signIn(email: email.trimmingCharacters(in: .whitespaces), password: password)
        if session.state.isSignedIn { password = "" }
    }

    private func clearErrorOnEdit() {
        if errorMessage != nil { session.dismissError() }
    }
}
