import SwiftUI
import OttDomain

// Seam placeholder (T0). M3 replaces this with the real app. Views import OttApplication and
// OttDomain only; Composition/AppComposition.swift is the single place that imports OttAdapters.
@main
struct OttChatApp: App {
    var body: some Scene {
        WindowGroup("ott chat") { Text("ott chat").padding() }
    }
}
