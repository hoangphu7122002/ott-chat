import AppKit
import SwiftUI

/// Renders a SwiftUI view to a PNG through a real `NSHostingView` in an offscreen window, so AppKit
/// controls (segmented picker, text fields, lists) draw as they do on screen, not as placeholders.
/// `ImageRenderer` cannot draw those. The size is fixed per scenario (the window the user sees).
@MainActor
enum Renderer {
    static var outputDirectory = URL(fileURLWithPath: "build/snapshots", isDirectory: true)
    private(set) static var written: [String] = []

    static func prepare() {
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        try? FileManager.default.createDirectory(at: outputDirectory, withIntermediateDirectories: true)
    }

    /// Lets queued tasks (store loads) and layout settle.
    static func settle(_ seconds: TimeInterval = 0.25) async {
        let until = Date().addingTimeInterval(seconds)
        while Date() < until {
            pump(0.02)
            try? await Task.sleep(for: .milliseconds(10))
        }
    }

    /// One slice of the run loop, so AppKit display and layout work runs. A sync function: `run(until:)`
    /// is refused inside async code.
    private static func pump(_ seconds: TimeInterval) {
        RunLoop.main.run(until: Date().addingTimeInterval(seconds))
    }

    static func snapshot<V: View>(_ name: String, size: CGSize, dark: Bool = false, _ view: V) async {
        let hosting = NSHostingView(rootView: view.frame(width: size.width, height: size.height))
        hosting.frame = CGRect(origin: .zero, size: size)
        let window = NSWindow(contentRect: hosting.frame, styleMask: [.borderless], backing: .buffered, defer: false)
        window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        window.contentView = hosting
        window.setFrame(hosting.frame, display: false)

        // L6: size from the hosting view's own idea of the content, then let it lay out and draw.
        await settle(0.35)
        hosting.layoutSubtreeIfNeeded()
        await settle(0.15)

        let scale = 2
        guard let rep = NSBitmapImageRep(
            bitmapDataPlanes: nil, pixelsWide: Int(size.width) * scale, pixelsHigh: Int(size.height) * scale,
            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
            colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
        ) else { return }
        rep.size = size
        hosting.cacheDisplay(in: hosting.bounds, to: rep)
        guard let png = rep.representation(using: .png, properties: [:]) else { return }
        let file = "admin-\(name).png"
        do {
            try png.write(to: outputDirectory.appendingPathComponent(file))
            written.append(file)
            print("wrote \(file)")
        } catch {
            print("FAILED \(file): \(error)")
        }
        window.contentView = nil
    }
}
