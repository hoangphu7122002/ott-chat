import SwiftUI
import OttApplication

/// Admin sign-in: email and password against the session store. The store's `signingIn` and
/// `error` states drive the button and the message.
public struct SignInView: View {
    let session: SessionStore
    @State private var email: String
    @State private var password: String

    public init(session: SessionStore, initialEmail: String = "", initialPassword: String = "") {
        self.session = session
        _email = State(initialValue: initialEmail)
        _password = State(initialValue: initialPassword)
    }

    private var submitting: Bool { session.state == .signingIn }
    private var errorMessage: String? {
        if case let .error(message) = session.state { return message }
        return nil
    }

    public var body: some View {
        CenteredCard {
            VStack(alignment: .leading, spacing: 12) {
                Text("Admin sign in").font(.title2.weight(.semibold))
                if let errorMessage {
                    Text(errorMessage).font(.callout).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
                }
                VStack(alignment: .leading, spacing: 4) {
                    Text("Email").font(.callout.weight(.medium))
                    TextField("", text: $email)
                        .textFieldStyle(.roundedBorder)
                        .textContentType(.username)
                        .disabled(submitting)
                }
                VStack(alignment: .leading, spacing: 4) {
                    Text("Password").font(.callout.weight(.medium))
                    SecureField("", text: $password)
                        .textFieldStyle(.roundedBorder)
                        .textContentType(.password)
                        .disabled(submitting)
                        .onSubmit(submit)
                }
                Button(action: submit) {
                    HStack(spacing: 6) {
                        if submitting { ProgressView().controlSize(.small) }
                        Text(submitting ? "Signing in…" : "Sign in").frame(maxWidth: .infinity)
                    }
                }
                .keyboardShortcut(.defaultAction)
                .controlSize(.large)
                .disabled(submitting || email.trimmingCharacters(in: .whitespaces).isEmpty || password.isEmpty)
                .padding(.top, 4)
            }
        }
    }

    private func submit() {
        guard !submitting else { return }
        let address = email.trimmingCharacters(in: .whitespaces)
        Task { await session.signIn(email: address, password: password) }
    }
}

/// The frame every pre-admin screen sits in: a card in the middle of the window.
struct CenteredCard<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View {
        ZStack {
            Color(nsColor: .windowBackgroundColor)
            content
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(24)
                .frame(width: 360)
                .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 12))
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.primary.opacity(0.12)))
                .shadow(color: .black.opacity(0.08), radius: 10, y: 3)
        }
    }
}
