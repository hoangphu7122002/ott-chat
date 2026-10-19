import SwiftUI
import OttCore

// Seam placeholder (T0). M3 replaces this with the real app.
@main
struct OttChatApp: App {
    var body: some Scene {
        WindowGroup("ott chat") { Text("ott chat \(OttCore.version)").padding() }
    }
}
