import SwiftUI

// The app. Views import OttApplication and OttDomain only; Composition/ is the single place
// that imports OttAdapters. The main window plus the Dock icon is the primary UI (plan L5).
public struct OttChatApp: App {
    @State private var model: AppModel

    public init() {
        let composition = AppComposition.fromEnvironment()
        _model = State(initialValue: AppModel(composition: composition))
    }

    public var body: some Scene {
        WindowGroup("ott chat") {
            RootView(model: model)
        }
        .defaultSize(width: 1000, height: 680)
        .commands {
            CommandGroup(after: .appInfo) {
                Divider()
                // ⌘⇧Q is macOS's own "Log Out" shortcut and never reaches the app, so ⌥⌘O.
                Button("Sign Out") { Task { await model.signOut() } }
                    .keyboardShortcut("o", modifiers: [.command, .option])
                    .disabled(!model.session.state.isSignedIn)
            }
        }
        Settings {
            PrivacySettingsView(store: model.privacy)
        }
    }
}
