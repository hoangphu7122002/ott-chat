import OttApplication
import OttDomain
import SwiftUI

/// Picks the screen from the session state (L10): sign-in, or the chat window.
struct RootView: View {
    let model: AppModel
    @State private var signIn: SignInViewModel
    @State private var attachments: AttachmentStore?

    init(model: AppModel) {
        self.model = model
        _signIn = State(initialValue: SignInViewModel(session: model.session))
        _attachments = State(initialValue: model.makeAttachmentStore())
    }

    var body: some View {
        Group {
            if model.launching {
                StatusView(kind: .loading, title: "Opening ott chat")
            } else {
                switch model.session.state {
                case .signedOut, .signingIn, .error:
                    SignInView(model: signIn)
                case let .signedIn(user):
                    shell(user, refreshing: false)
                case let .refreshing(user):
                    shell(user, refreshing: true)
                }
            }
        }
        .frame(minWidth: 820, minHeight: 520)
        .background(Color(nsColor: .windowBackgroundColor))
        .task { await model.launch() }
    }

    private func shell(_ user: AuthUser, refreshing: Bool) -> some View {
        ChatShellView(chat: model.chat(for: user), user: user, isRefreshing: refreshing, attachments: attachments) {
            Task { await model.signOut() }
        }
    }
}
