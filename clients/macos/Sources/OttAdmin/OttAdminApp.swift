import SwiftUI
import OttApplication
import OttAdminUI
import OttComposition

/// The admin app (release #15, A1). The window is the primary UI; there is no menu bar item (L5).
/// This file is the app's composition root: it asks OttComposition for the wired stores and hands
/// them to views. Views never see an adapter.
@main
struct OttAdminApp: App {
    var body: some Scene {
        WindowGroup("ott-chat admin") {
            AppRoot()
                .frame(minWidth: 1000, minHeight: 640)
        }
        .defaultSize(width: 1180, height: 760)
    }
}

/// What launch produced: the wired stores, or the reason there are none.
@MainActor
enum Launch {
    case ready(session: SessionStore, access: AdminAccessStore)
    case misconfigured(String)

    static func start() -> Launch {
        do {
            let composition = try AdminComposition.live()
            return .ready(session: composition.session, access: AdminAccessStore(admin: composition.admin))
        } catch {
            return .misconfigured((error as? LocalizedError)?.errorDescription ?? error.localizedDescription)
        }
    }
}

private struct AppRoot: View {
    @State private var launch = Launch.start()
    @State private var restored = false

    var body: some View {
        switch launch {
        case let .misconfigured(message):
            ConfigErrorView(message: message)
        case let .ready(session, access):
            if restored {
                AdminRootView(session: session, access: access)
            } else {
                CheckingAccessView().task {
                    await session.restore()
                    restored = true
                }
            }
        }
    }
}
