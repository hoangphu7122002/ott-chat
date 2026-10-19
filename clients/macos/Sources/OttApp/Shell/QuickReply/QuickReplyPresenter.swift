import AppKit
import Observation
import OttApplication
import SwiftUI

/// A panel that can take keyboard focus without activating the app, so typing a quick reply does
/// not pull the user out of the app they are in (L5).
private final class QuickReplyPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
}

/// Shows `QuickReplyStore` in a floating `NSPanel` that also appears over full-screen spaces
/// (L5), and resizes it from the hosting view's `fittingSize` on every state change (L6).
@MainActor
final class QuickReplyPresenter {
    private let store: QuickReplyStore
    private let host: NSHostingView<QuickReplyView>
    private var panel: NSPanel?

    init(store: QuickReplyStore) {
        self.store = store
        host = NSHostingView(rootView: QuickReplyView(store: store))
        observe()
    }

    /// Opens the panel for a conversation.
    func present(conversationId: String, title: String) {
        store.show(conversationId: conversationId, title: title)
    }

    func dismiss() { store.hide() }

    // MARK: - State to panel

    private func observe() {
        withObservationTracking {
            _ = store.state
        } onChange: { [weak self] in
            Task { @MainActor in
                self?.sync()
                self?.observe()
            }
        }
    }

    private func sync() {
        guard store.state.isVisible else {
            panel?.orderOut(nil)
            return
        }
        let panel = panel ?? makePanel()
        self.panel = panel
        let wasVisible = panel.isVisible
        resize(panel, anchoringTop: wasVisible)
        if !wasVisible {
            position(panel)
            panel.makeKeyAndOrderFront(nil)
        }
        // SwiftUI lays the new state out after this turn of the run loop; measure again.
        DispatchQueue.main.async { [weak self, weak panel] in
            guard let self, let panel, self.store.state.isVisible else { return }
            self.resize(panel, anchoringTop: true)
        }
    }

    private func makePanel() -> NSPanel {
        let panel = QuickReplyPanel(
            contentRect: NSRect(x: 0, y: 0, width: 420, height: 120),
            styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true
        )
        panel.isFloatingPanel = true
        panel.level = .floating
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient]
        panel.contentView = host
        return panel
    }

    /// L6: size from `fittingSize`, keeping the top edge where it was.
    private func resize(_ panel: NSPanel, anchoringTop: Bool) {
        host.layoutSubtreeIfNeeded()
        let size = host.fittingSize
        guard size.width > 0, size.height > 0 else { return }
        var frame = panel.frame
        let top = frame.maxY
        frame.size = size
        if anchoringTop { frame.origin.y = top - size.height }
        panel.setFrame(frame, display: true)
    }

    private func position(_ panel: NSPanel) {
        let screen = NSScreen.main ?? NSScreen.screens.first
        guard let area = screen?.visibleFrame else { return }
        let size = panel.frame.size
        panel.setFrameOrigin(NSPoint(x: area.midX - size.width / 2, y: area.maxY - area.height * 0.25 - size.height))
    }
}
