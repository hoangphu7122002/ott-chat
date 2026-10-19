import SwiftUI

struct SignInView: View {
    @Bindable var model: SignInViewModel
    @FocusState private var focus: Field?
    private enum Field { case email, password }

    var body: some View {
        VStack(spacing: 18) {
            Image(systemName: "bubble.left.and.bubble.right.fill")
                .font(.system(size: 40)).foregroundStyle(Color.accentColor)
            Text("ott chat").font(.largeTitle.weight(.semibold))

            VStack(alignment: .leading, spacing: 12) {
                labelled("Email") {
                    FieldBox {
                        OttTextField(text: $model.email, prompt: "you@example.com")
                            .textContentType(.username).focused($focus, equals: .email)
                            .onSubmit { focus = .password }
                    }
                }
                labelled("Password") {
                    FieldBox {
                        OttTextField(text: $model.password, prompt: "Password", secure: true)
                            .textContentType(.password).focused($focus, equals: .password)
                            .onSubmit { Task { await model.submit() } }
                    }
                }
            }
            .disabled(model.isSigningIn)

            if let error = model.errorMessage {
                Label(error, systemImage: "exclamationmark.circle.fill")
                    .font(.callout).foregroundStyle(.red)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("sign-in-error")
            }

            Button {
                Task { await model.submit() }
            } label: {
                ZStack {
                    Text("Sign in").opacity(model.isSigningIn ? 0 : 1)
                    if model.isSigningIn { ProgressView().controlSize(.small) }
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(PrimaryButtonStyle())
            .keyboardShortcut(.defaultAction)
            .disabled(!model.canSubmit)
        }
        .padding(32)
        .frame(width: 380)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .onAppear { focus = .email }
    }

    private func labelled<Content: View>(_ title: String, @ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.callout.weight(.medium)).foregroundStyle(.secondary)
            content()
        }
    }
}
