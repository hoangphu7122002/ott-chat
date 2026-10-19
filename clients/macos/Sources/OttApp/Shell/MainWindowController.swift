import AppKit

/// Shows, hides and toggles the main window. The global hotkey and notification taps call this;
/// it finds the window through AppKit so it does not depend on how M3 declares the scene.
@MainActor
enum MainWindowController {
    private static var mainWindow: NSWindow? {
        NSApp.windows.first { !($0 is NSPanel) && $0.canBecomeMain }
    }

    static func reveal() {
        NSApp.unhide(nil)
        if let window = mainWindow {
            if window.isMiniaturized { window.deminiaturize(nil) }
            window.makeKeyAndOrderFront(nil)
        }
        NSApp.activate()
    }

    /// Frontmost and visible: hide the app. Otherwise bring the window forward.
    static func toggle() {
        if NSApp.isActive, let window = mainWindow, window.isVisible, !window.isMiniaturized {
            NSApp.hide(nil)
        } else {
            reveal()
        }
    }
}
