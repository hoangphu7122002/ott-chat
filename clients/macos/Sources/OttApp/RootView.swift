import OttApplication
import OttDomain
import SwiftUI

/// Picks the screen from the session state (L10): sign-in, or the chat window.
struct RootView: View {
    let model: AppModel
    @State private var signIn: SignInViewModel

    init(model: AppModel) {
        self.model = model
        _signIn = State(initialValue: SignInViewModel(session: model.session))
    }

    var body: some View {
        Group {
            if model.launching {
                StatusView(kind: .loading, title: "Opening ott chat")
            } else {
                switch model.session.state {
                case .signedOut, .signingIn, .error:
                    SignInView(model: signIn)
                case let .signedIn(user), let .refreshing(user):
                    // One branch: a token refresh flips `signedIn` and `refreshing` all day, and two
                    // branches would rebuild the window each time (draft, scroll and selection lost).
                    shell(user, refreshing: isRefreshing)
                }
            }
        }
        .frame(minWidth: 820, minHeight: 520)
        .background(Color(nsColor: .windowBackgroundColor))
        .task { await model.launch() }
    }

    private var isRefreshing: Bool {
        if case .refreshing = model.session.state { true } else { false }
    }

    private func shell(_ user: AuthUser, refreshing: Bool) -> some View {
        ChatShellView(
            chat: model.chat(for: user), user: user, isRefreshing: refreshing,
            attachments: model.attachments(for: user), invites: model.invites(for: user),
            friendsOnline: model.friendsOnline(for: user)
        ) {
            Task { await model.signOut() }
        }
    }
}
